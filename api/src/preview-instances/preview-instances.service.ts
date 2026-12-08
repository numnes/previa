import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { execFile } from 'child_process';
import { join } from 'path';
import { promisify } from 'util';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  isEnvVarsMap,
  normalizeEnvVars,
  type EnvVarsMap,
} from '../common/env-vars.util';
import type { DeployMeta } from '../deploy/deploy-meta';
import type { DeployJobPayload } from '../deploy/deploy.processor';
import { formatDeployError } from '../deploy/format-deploy-error';
import {
  abortStagingDeploy,
  isCoreDeployProcessRunning,
  killCoreDeployProcess,
  runCoreAbortZeroDowntime,
  runCoreDeployScript,
  runCorePauseScript,
  runCorePromoteZeroDowntime,
  runCoreResumeScript,
  runCoreSleepScript,
  type DeployAppEnvInput,
} from '../deploy/deploy-exec.helper';
import { resolveDeployConcurrency } from '../deploy/deploy-concurrency.util';
import { pm2AppName, sanitizeBranchSlug, previewUriPath } from '../deploy/pm2-name.util';
import { PreviewInstance } from '../entities/preview-instance.entity';
import { PreviewInstanceStatusEvent } from '../entities/preview-instance-status-event.entity';
import { ProjectsService } from '../projects/projects.service';
import { fetchPm2ByName, type Pm2Monit } from '../instances/pm2-list.helper';
import { fetchDockerByName } from '../instances/docker-list.helper';
import { CLICKUP_API_TOKEN_KEY, SettingsService } from '../settings/settings.service';
import {
  DiscordNotificationsService,
  type StatusChangeNotifyPayload,
} from '../notifications/discord-notifications.service';
import { ClickupNotificationsService } from '../notifications/clickup-notifications.service';
import { extractClickupTaskId } from '../notifications/clickup-task.util';
import type { PreviewStatus } from './preview-status';
import {
  effectiveZeroDowntime,
  projectHasHealthCheck,
} from './zero-downtime.util';
import {
  computeActiveExpiresAt,
  computeExistenceExpiresAt,
  lifetimeDurationMs,
} from './instance-lifetime.util';
import {
  buildHealthCheckUrl,
  HEALTH_CHECK_POLL_INTERVAL_MS,
  normalizeHealthCheckPath,
  probeHealthCheckUrl,
  resolveExpectedHealthStatus,
  resolveHealthCheckTimeoutMinutes,
  sleep,
} from './health-check.util';
import {
  appendRuntimeLogsToError,
  captureRuntimeLogs,
} from './runtime-logs.helper';
import { WakeQueue } from './wake-queue';
import { stat } from 'fs/promises';
import { existsSync } from 'fs';

export type { DeployMeta } from '../deploy/deploy-meta';

const execFileAsync = promisify(execFile);

export type RuntimeInfo = {
  online: boolean;
  status: string | null;
  monit?: Pm2Monit | null;
};

export type RuntimeMaps = {
  pm2: Map<string, { status: string | null; monit?: Pm2Monit }>;
  docker: Map<string, { running: boolean; status: string | null }>;
  /** Token ClickUp configurado em Settings (global). */
  clickupConfigured: boolean;
};

export type InstanceListItem = {
  id: string;
  projectId: string;
  projectSlug: string;
  projectServerUrl: string | null;
  branch: string;
  branchSlug: string;
  pm2Name: string;
  /** Nome do processo/container em execução (pm2 name ou docker container). */
  runtimeName: string;
  /** pm2 | docker */
  runner: string;
  port: number | null;
  status: string;
  /** Runtime (pm2 ou docker) reporta processo online (pode divergir do status do banco). */
  runtimeOnline: boolean;
  /** Status bruto do runtime (ex.: "online" no pm2, "Up 2 minutes" no docker). */
  runtimeStatus: string | null;
  /** @deprecated use runtimeOnline */
  pm2Online: boolean;
  /** @deprecated use runtimeOnline */
  active: boolean;
  /** @deprecated use runtimeStatus */
  pm2Status: string | null;
  monit?: Pm2Monit | null;
  previewUrl: string | null;
  /** Mensagem do último deploy com falha (status error). */
  lastDeployError: string | null;
  /** Pausa automática quando active (ISO). null = sem limite ou não está active. */
  activeExpiresAt: Date | null;
  /** Remoção automática desde criação (ISO). null = sem limite. */
  existenceExpiresAt: Date | null;
  hasActiveLifetimeLimit: boolean;
  hasExistenceLifetimeLimit: boolean;
  /** Override de env desta instância. */
  envVars: EnvVarsMap;
  /** Envs padrão do projeto (antes do merge com envVars). */
  projectEnvVars: EnvVarsMap;
  /** Pausa automática por inatividade (idle sleep); nginx aponta para wake. */
  idleSleep: boolean;
  /** ClickUp task id (manual ou resolvido da branch). */
  clickupTaskId: string | null;
  clickupTaskUrl: string | null;
  clickupTaskStatus: string | null;
  /** true = vínculo manual; não comenta automaticamente. */
  clickupManualLink: boolean;
  /** Related ClickUp task ids (linked + dependencies) for search. */
  clickupRelatedTaskIds: string[];
  /** Token ClickUp configurado em Settings (mesma flag em todas as linhas). */
  clickupConfigured: boolean;
  /** Per-instance ZD flag (ignored when project forces ZD). */
  zeroDowntimeEnabled: boolean;
  /** Project forces ZD on all branches. */
  projectZeroDowntimeEnabled: boolean;
  /** Effective ZD for this row (project || instance). */
  zeroDowntimeEffective: boolean;
  /** Staging build/cutover in progress. */
  zeroDowntimeInProgress: boolean;
  /** Project has a health check path (required to enable ZD). */
  projectHealthCheckConfigured: boolean;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class PreviewInstancesService {
  private readonly log = new Logger(PreviewInstancesService.name);
  /** Fila de wake (idle sleep); concorrência = PREVIA_DEPLOY_CONCURRENCY. */
  private readonly wakeQueue: WakeQueue;
  /**
   * Enquanto o job ativo morre por cancel/restart, não gravar status error
   * genérico por cima da transição explícita.
   */
  private readonly suppressDeployFinalize = new Set<string>();

  constructor(
    @InjectRepository(PreviewInstance)
    private readonly repo: Repository<PreviewInstance>,
    @InjectRepository(PreviewInstanceStatusEvent)
    private readonly events: Repository<PreviewInstanceStatusEvent>,
    @Inject(forwardRef(() => ProjectsService))
    private readonly projects: ProjectsService,
    private readonly settings: SettingsService,
    private readonly discordNotifications: DiscordNotificationsService,
    private readonly clickupNotifications: ClickupNotificationsService,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectQueue('deploy')
    private readonly deployQueue: Queue<DeployJobPayload>,
  ) {
    const wakeConcurrency = resolveDeployConcurrency(
      this.config.get<string>('PREVIA_DEPLOY_CONCURRENCY'),
    );
    this.wakeQueue = new WakeQueue(wakeConcurrency);
    this.log.log(`Wake queue concurrency=${wakeConcurrency}`);
  }

  private async enqueueRedeployJob(
    projectSlug: string,
    branch: string,
    gitUrl: string,
    options?: { forceFullDeploy?: boolean },
  ) {
    const branchSlug = sanitizeBranchSlug(branch);
    const jobId = `deploy:${projectSlug}:${branchSlug}`;
    try {
      await this.deployQueue.add(
        'create',
        {
          projectSlug,
          branch,
          gitUrl,
          forceFullDeploy: options?.forceFullDeploy,
        },
        {
          jobId,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Job já na fila (mesmo jobId) — ok sob concorrência / processWaitingQueue.
      if (/already exists|Job.*exist/i.test(msg)) {
        this.log.debug(`Deploy job já enfileirado: ${jobId}`);
        return;
      }
      throw e;
    }
  }

  /** Remove deploy BullMQ job waiting/active for this branch (not yet finished). */
  async cancelPendingDeployJob(
    projectSlug: string,
    branch: string,
  ): Promise<boolean> {
    const branchSlug = sanitizeBranchSlug(branch);
    const jobId = `deploy:${projectSlug}:${branchSlug}`;
    const job = await this.deployQueue.getJob(jobId);
    if (!job) return false;
    const state = await job.getState();
    if (state === 'active') {
      this.log.debug(
        `Deploy job ${jobId} already active — not cancelled on sleep`,
      );
      return false;
    }
    await job.remove();
    this.log.log(`Deploy job ${jobId} cancelado (instância entrou em idle sleep)`);
    return true;
  }

  private deployInterruptKey(projectSlug: string, branch: string): string {
    return `${projectSlug}/${branch}`;
  }

  /** Mata o build e espera o job BullMQ soltar o id estável. */
  private async stopInFlightDeploy(
    projectSlug: string,
    branch: string,
  ): Promise<void> {
    const key = this.deployInterruptKey(projectSlug, branch);
    this.suppressDeployFinalize.add(key);
    try {
      await killCoreDeployProcess(this.config, projectSlug, branch);
      await this.waitAndRemoveDeployJob(projectSlug, branch);
    } finally {
      this.suppressDeployFinalize.delete(key);
    }
  }

  private async waitAndRemoveDeployJob(
    projectSlug: string,
    branch: string,
  ): Promise<void> {
    const jobId = `deploy:${projectSlug}:${sanitizeBranchSlug(branch)}`;
    const started = Date.now();
    while (Date.now() - started < 20_000) {
      const job = await this.deployQueue.getJob(jobId);
      if (!job) return;
      const state = await job.getState();
      if (state !== 'active') {
        await job.remove().catch(() => undefined);
        return;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    const stuck = await this.deployQueue.getJob(jobId);
    if (!stuck) return;
    try {
      await stuck.remove();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.warn(`Não foi possível remover o job de deploy ${jobId}: ${msg}`);
    }
  }

  /**
   * Cancela um deploy preso em `deploying` (ou staging ZD): mata o build.
   * Clássico vira `error` e libera o slot. ZD mantém a versão anterior no ar.
   * A flag ZD é limpa antes do cleanup para não ficar presa se o abort travar.
   */
  async cancelDeploy(id: string): Promise<InstanceListItem> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) throw new NotFoundException();
    const zd = row.status === 'active' && row.zeroDowntimeInProgress;
    if (row.status !== 'deploying' && !zd) {
      throw new BadRequestException(
        'Só é possível cancelar um deploy que está em andamento',
      );
    }

    // Unstick UI/DB immediately; cleanup below is best-effort.
    row.zeroDowntimeInProgress = false;
    row.lastDeployError = zd
      ? 'Zero-downtime deploy cancelled. The previous version is still serving.'
      : 'Deploy cancelled. The build process was stopped.';
    await this.repo.save(row);
    if (!zd && row.status !== 'error') {
      await this.setStatus(row, 'error');
    }

    await this.stopInFlightDeploy(row.project.slug, row.branch);

    if (zd) {
      await abortStagingDeploy(this.config, row.project.slug, row.branch).catch(
        (e) => {
          const msg = e instanceof Error ? e.message : String(e);
          this.log.warn(`abort staging ${row.project.slug}/${row.branch}: ${msg}`);
        },
      );
    } else {
      await runCorePauseScript(this.config, row.project.slug, row.branch).catch(
        (e) => {
          const msg = e instanceof Error ? e.message : String(e);
          this.log.warn(`pause após cancel ${row.project.slug}/${row.branch}: ${msg}`);
        },
      );
    }

    await this.processWaitingQueue();
    const maps = await this.fetchRuntimeMaps();
    const updated = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    return this.buildListItem(updated as PreviewInstance, maps);
  }

  /**
   * Mata o build atual e enfileira o deploy de novo, reusando o slot
   * se a instância ainda está `deploying`.
   * ZD: limpa in-progress aqui; o worker marca de novo em reserveDeployOrQueue.
   */
  async forceRestartDeploy(id: string): Promise<InstanceListItem> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) throw new NotFoundException();
    const zd = row.status === 'active' && row.zeroDowntimeInProgress;
    if (row.status !== 'deploying' && !zd) {
      throw new BadRequestException(
        'Só é possível reiniciar um deploy que está em andamento',
      );
    }

    await this.stopInFlightDeploy(row.project.slug, row.branch);

    if (zd) {
      await abortStagingDeploy(this.config, row.project.slug, row.branch).catch(
        (e) => {
          const msg = e instanceof Error ? e.message : String(e);
          this.log.warn(`abort staging ${row.project.slug}/${row.branch}: ${msg}`);
        },
      );
    }

    const fresh = await this.repo.findOne({ where: { id } });
    if (!fresh) throw new NotFoundException();
    fresh.lastDeployError = null;
    // Don't leave ZD sticky if the new job never starts; reserve() sets it again.
    fresh.zeroDowntimeInProgress = false;
    if (!zd && fresh.status !== 'deploying') {
      fresh.status = 'deploying';
    }
    await this.repo.save(fresh);

    await this.enqueueRedeployJob(
      row.project.slug,
      row.branch,
      row.project.gitUrl,
      { forceFullDeploy: true },
    );

    const maps = await this.fetchRuntimeMaps();
    const updated = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    return this.buildListItem(updated as PreviewInstance, maps);
  }

  /**
   * Limpa `zeroDowntimeInProgress` quando não há job BullMQ nem deploy.sh ativo.
   * Evita badge eterno após job perdido / API reiniciada no meio do ZD.
   */
  async clearStaleZeroDowntimeFlags(): Promise<number> {
    const rows = await this.repo.find({
      where: { zeroDowntimeInProgress: true, status: 'active' },
      relations: ['project'],
    });
    let cleared = 0;
    for (const row of rows) {
      if (!row.project) continue;
      const jobId = `deploy:${row.project.slug}:${sanitizeBranchSlug(row.branch)}`;
      const job = await this.deployQueue.getJob(jobId);
      let jobBusy = false;
      if (job) {
        const state = await job.getState();
        jobBusy =
          state === 'active' || state === 'waiting' || state === 'delayed';
      }
      const buildRunning = await isCoreDeployProcessRunning(
        this.config,
        row.project.slug,
        row.branch,
      );
      if (jobBusy || buildRunning) continue;
      row.zeroDowntimeInProgress = false;
      if (!row.lastDeployError) {
        row.lastDeployError =
          'Zero-downtime redeploy was interrupted. The previous version is still serving.';
      }
      await this.repo.save(row);
      cleared++;
      this.log.warn(
        `Cleared stale zeroDowntimeInProgress for ${row.project.slug}/${row.branch}`,
      );
    }
    return cleared;
  }

  async resolveBranchSlug(projectSlug: string, branch: string): Promise<string> {
    const project = await this.projects.getBySlug(projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch },
    });
    return row?.branchSlug ?? sanitizeBranchSlug(branch);
  }

  /**
   * Deploy jobs enqueued before idle sleep should resume, not full-redeploy.
   * Webhook / Activate pass forceFullDeploy=true to override.
   */
  async shouldResumeIdleSleepInsteadOfDeploy(
    projectSlug: string,
    branch: string,
    forceFullDeploy?: boolean,
  ): Promise<boolean> {
    if (forceFullDeploy) return false;
    const project = await this.projects.getBySlug(projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch },
    });
    return row?.status === 'paused' && row.idleSleep === true;
  }

  private async appendEvent(
    instanceId: string,
    oldStatus: string | null,
    newStatus: string,
  ) {
    await this.events.save(
      this.events.create({
        instanceId,
        oldStatus,
        newStatus,
      }),
    );
    this.discordNotifications.notifyStatusChangeSafe({
      instanceId,
      oldStatus,
      newStatus,
    });
    if (newStatus === 'active') {
      this.clickupNotifications.notifyPreviewReadySafe(instanceId);
    }
  }

  private async setStatus(row: PreviewInstance, next: PreviewStatus) {
    const prev = row.status;
    if (prev === next) return row;
    row.status = next;
    if (next === 'active') {
      row.activatedAt = new Date();
      row.idleSleep = false;
    }
    const saved = await this.repo.save(row);
    await this.appendEvent(saved.id, prev, next);
    return saved;
  }

  async countActiveSlots(): Promise<number> {
    return this.repo.count({ where: { status: 'active' } });
  }

  /** Slots ocupados: active + deploying (reserva enquanto o build/start roda). */
  async countOccupiedSlots(): Promise<number> {
    return this.repo.count({
      where: { status: In(['active', 'deploying']) },
    });
  }

  /**
   * Reserva atômica de slot (advisory lock) antes do shell de deploy.
   * Conta active+deploying. Mesma branch já active/deploying reusa o slot.
   * Zero-downtime redeploy de branch active → 'run-zd' (sem mudar status / sem slot extra).
   * Sem vaga → status waiting e retorna 'queued'.
   */
  async reserveDeployOrQueue(
    projectSlug: string,
    branch: string,
  ): Promise<'queued' | 'run' | 'run-zd'> {
    const max = await this.settings.getMaxActiveInstances();
    const branchSlug = sanitizeBranchSlug(branch);
    const pm2Name = pm2AppName(projectSlug, branch);
    const pendingNotifications: StatusChangeNotifyPayload[] = [];

    const result = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext('previa-slot-reserve'))`,
      );

      const project = await this.projects.getBySlug(projectSlug);
      const repo = manager.getRepository(PreviewInstance);
      const eventsRepo = manager.getRepository(PreviewInstanceStatusEvent);
      let row = await repo.findOne({
        where: { projectId: project.id, branch },
      });

      // ZD redeploy: keep active, mark in-progress, skip slot / deploying transition.
      if (
        row?.status === 'active' &&
        effectiveZeroDowntime(project, row) &&
        projectHasHealthCheck(project)
      ) {
        row.branchSlug = branchSlug;
        row.zeroDowntimeInProgress = true;
        row.lastDeployError = null;
        await repo.save(row);
        this.log.log(
          `Zero-downtime redeploy ${projectSlug}/${branch} — staging build (slot reused)`,
        );
        return 'run-zd';
      }

      const occupiesSlot =
        !!row && (row.status === 'active' || row.status === 'deploying');
      const occupied = await repo.count({
        where: { status: In(['active', 'deploying']) },
      });

      if (!occupiesSlot && occupied >= max) {
        if (!row) {
          row = repo.create({
            projectId: project.id,
            branch,
            branchSlug,
            pm2Name,
            port: null,
            status: 'waiting',
            idleSleep: false,
            zeroDowntimeEnabled: false,
            zeroDowntimeInProgress: false,
          });
          await repo.save(row);
          await eventsRepo.save(
            eventsRepo.create({
              instanceId: row.id,
              oldStatus: null,
              newStatus: 'waiting',
            }),
          );
          pendingNotifications.push({
            instanceId: row.id,
            oldStatus: null,
            newStatus: 'waiting',
          });
        } else if (row.status !== 'waiting') {
          const prev = row.status;
          row.branchSlug = branchSlug;
          row.pm2Name = pm2Name;
          row.status = 'waiting';
          row.zeroDowntimeInProgress = false;
          await repo.save(row);
          await eventsRepo.save(
            eventsRepo.create({
              instanceId: row.id,
              oldStatus: prev,
              newStatus: 'waiting',
            }),
          );
          pendingNotifications.push({
            instanceId: row.id,
            oldStatus: prev,
            newStatus: 'waiting',
          });
        } else {
          row.branchSlug = branchSlug;
          row.pm2Name = pm2Name;
          await repo.save(row);
        }
        this.log.log(
          `Deploy enfileirado (waiting) ${projectSlug}/${branch} — ocupados ${occupied}/${max}`,
        );
        return 'queued';
      }

      if (!row) {
        row = repo.create({
          projectId: project.id,
          branch,
          branchSlug,
          pm2Name,
          port: null,
          status: 'deploying',
          lastDeployError: null,
          idleSleep: false,
          zeroDowntimeEnabled: false,
          zeroDowntimeInProgress: false,
        });
        await repo.save(row);
        await eventsRepo.save(
          eventsRepo.create({
            instanceId: row.id,
            oldStatus: null,
            newStatus: 'deploying',
          }),
        );
        pendingNotifications.push({
          instanceId: row.id,
          oldStatus: null,
          newStatus: 'deploying',
        });
      } else {
        const prev = row.status;
        row.branchSlug = branchSlug;
        row.pm2Name = pm2Name;
        row.lastDeployError = null;
        row.idleSleep = false;
        row.zeroDowntimeInProgress = false;
        if (prev !== 'deploying') {
          row.status = 'deploying';
          await repo.save(row);
          await eventsRepo.save(
            eventsRepo.create({
              instanceId: row.id,
              oldStatus: prev,
              newStatus: 'deploying',
            }),
          );
          pendingNotifications.push({
            instanceId: row.id,
            oldStatus: prev,
            newStatus: 'deploying',
          });
        } else {
          await repo.save(row);
        }
      }
      return 'run';
    });

    for (const payload of pendingNotifications) {
      this.discordNotifications.notifyStatusChangeSafe(payload);
    }
    return result;
  }

  /** @deprecated use reserveDeployOrQueue */
  async classifyDeployOrQueue(
    projectSlug: string,
    branch: string,
  ): Promise<'queued' | 'run_shell'> {
    const r = await this.reserveDeployOrQueue(projectSlug, branch);
    return r === 'queued' ? 'queued' : 'run_shell';
  }

  /** @deprecated prefer reserveDeployOrQueue */
  async markDeploying(projectSlug: string, branch: string): Promise<PreviewInstance> {
    await this.reserveDeployOrQueue(projectSlug, branch);
    const project = await this.projects.getBySlug(projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch },
    });
    if (!row) {
      throw new Error('Instância não encontrada após reserveDeployOrQueue');
    }
    return row;
  }

  /** Envs do projeto (+ override da instância se já existir) para o shell de deploy. */
  async resolveDeployAppEnv(
    projectSlug: string,
    branch: string,
  ): Promise<DeployAppEnvInput> {
    const project = await this.projects.getBySlug(projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch },
    });
    return {
      projectEnv: normalizeEnvVars(project.envVars),
      instanceEnv: normalizeEnvVars(row?.envVars),
      portEnvNames: project.portEnvNames ?? [],
    };
  }

  async updateEnvVars(id: string, envVars: unknown): Promise<InstanceListItem> {
    if (!isEnvVarsMap(envVars)) {
      throw new BadRequestException(
        'envVars inválido: chaves devem ser nomes de env ([A-Za-z_][A-Za-z0-9_]*) e valores string',
      );
    }
    const row = await this.repo.findOne({ where: { id }, relations: ['project'] });
    if (!row?.project) {
      throw new NotFoundException(`Instância "${id}" não encontrada`);
    }
    row.envVars = normalizeEnvVars(envVars);
    await this.repo.save(row);
    const maps = await this.fetchRuntimeMaps();
    const fresh = await this.repo.findOne({ where: { id }, relations: ['project'] });
    return this.buildListItem(fresh as PreviewInstance, maps);
  }

  async persistDeployMeta(meta: DeployMeta): Promise<PreviewInstance> {
    const project = await this.projects.getBySlug(meta.projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch: meta.branch },
    });
    if (!row) {
      throw new Error('Instância em deploying não encontrada após shell');
    }
    row.branchSlug = meta.branchSlug;
    row.pm2Name = meta.pm2Name;
    row.port = meta.port;
    row.runner = meta.runner ?? 'pm2';
    row.lastDeployError = null;
    row.idleSleep = false;
    await this.repo.save(row);
    return row;
  }

  /**
   * Após deploy/resume: persiste metadados, aguarda health check (se configurado)
   * e só então marca active. Em timeout, pausa runtime e marca error com logs.
   * Zero-downtime: HC na porta staging antes do cutover; falha mantém active + versão antiga.
   */
  async awaitHealthCheckAndFinalize(meta: DeployMeta): Promise<PreviewInstance> {
    const project = await this.projects.getBySlug(meta.projectSlug);

    if (meta.zeroDowntime) {
      return this.awaitZeroDowntimeHealthCheckAndFinalize(project, meta);
    }

    const row = await this.persistDeployMeta(meta);
    const healthPath = normalizeHealthCheckPath(project.healthCheckPath);

    if (!healthPath) {
      await this.setStatus(row, 'active');
      return (await this.repo.findOne({ where: { id: row.id } })) as PreviewInstance;
    }

    const expectedStatus = resolveExpectedHealthStatus(project.healthCheckStatus);
    const timeoutMinutes = resolveHealthCheckTimeoutMinutes(
      project.healthCheckTimeoutMinutes,
    );
    const url = buildHealthCheckUrl(project, meta, healthPath);
    const deadline = Date.now() + timeoutMinutes * 60_000;
    let lastProbe = 'sem resposta';

    this.log.log(
      `Health check ${meta.projectSlug}/${meta.branch} → ${url} (HTTP ${expectedStatus}, ${timeoutMinutes} min)`,
    );

    while (Date.now() < deadline) {
      const probe = await probeHealthCheckUrl(url, expectedStatus);
      if (probe.ok) {
        await this.setStatus(row, 'active');
        return (await this.repo.findOne({ where: { id: row.id } })) as PreviewInstance;
      }
      lastProbe = probe.error ?? `HTTP ${probe.statusCode ?? '?'}`;
      await sleep(HEALTH_CHECK_POLL_INTERVAL_MS);
    }

    await this.finalizeHealthCheckFailure(
      project.slug,
      row.branch,
      meta,
      url,
      expectedStatus,
      timeoutMinutes,
      lastProbe,
    );
    throw new Error(
      `Health check timeout após ${timeoutMinutes} min (${lastProbe})`,
    );
  }

  private async awaitZeroDowntimeHealthCheckAndFinalize(
    project: { slug: string; healthCheckPath: string | null; healthCheckStatus: number | null; healthCheckTimeoutMinutes: number | null; serverUrl: string | null },
    meta: DeployMeta,
  ): Promise<PreviewInstance> {
    const row = await this.repo.findOne({
      where: { projectId: (await this.projects.getBySlug(meta.projectSlug)).id, branch: meta.branch },
      relations: ['project'],
    });
    if (!row) {
      throw new Error('Instância não encontrada para zero-downtime finalize');
    }

    const healthPath = normalizeHealthCheckPath(project.healthCheckPath);
    if (!healthPath) {
      await this.finalizeZeroDowntimeFailure(
        meta,
        'Zero-downtime requires a health check path on the project.',
      );
      throw new Error('Zero-downtime requires a health check path');
    }

    const expectedStatus = resolveExpectedHealthStatus(project.healthCheckStatus);
    const timeoutMinutes = resolveHealthCheckTimeoutMinutes(
      project.healthCheckTimeoutMinutes,
    );
    const url = buildHealthCheckUrl(project, meta, healthPath);
    const deadline = Date.now() + timeoutMinutes * 60_000;
    let lastProbe = 'sem resposta';

    this.log.log(
      `ZD health check ${meta.projectSlug}/${meta.branch} → ${url} (HTTP ${expectedStatus}, ${timeoutMinutes} min)`,
    );

    while (Date.now() < deadline) {
      const probe = await probeHealthCheckUrl(url, expectedStatus);
      if (probe.ok) {
        try {
          await runCorePromoteZeroDowntime(
            this.config,
            meta.projectSlug,
            meta.branch,
            meta,
          );
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          await this.finalizeZeroDowntimeFailure(
            meta,
            `Zero-downtime cutover failed after health check OK: ${msg}`,
          );
          throw e;
        }
        row.pm2Name = meta.stagingPm2Name || meta.pm2Name;
        row.port = meta.port;
        row.runner = meta.runner ?? row.runner ?? 'pm2';
        row.branchSlug = meta.branchSlug;
        row.lastDeployError = null;
        row.zeroDowntimeInProgress = false;
        row.idleSleep = false;
        await this.repo.save(row);
        if (row.status !== 'active') {
          await this.setStatus(row, 'active');
        }
        this.log.log(
          `ZD promote OK ${meta.projectSlug}/${meta.branch} → ${row.pm2Name}:${row.port}`,
        );
        return (await this.repo.findOne({ where: { id: row.id } })) as PreviewInstance;
      }
      lastProbe = probe.error ?? `HTTP ${probe.statusCode ?? '?'}`;
      await sleep(HEALTH_CHECK_POLL_INTERVAL_MS);
    }

    const message =
      `Zero-downtime deploy failed: health check did not return HTTP ${expectedStatus} within ${timeoutMinutes} min.\n` +
      `The previous version is still serving traffic.\n` +
      `URL: ${url}\n` +
      `Last attempt: ${lastProbe}`;
    await this.finalizeZeroDowntimeFailure(meta, message);
    throw new Error(`Zero-downtime health check timeout após ${timeoutMinutes} min (${lastProbe})`);
  }

  async finalizeZeroDowntimeFailure(
    meta: DeployMeta,
    message: string,
  ): Promise<void> {
    const project = await this.projects.getBySlug(meta.projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch: meta.branch },
    });
    if (!row) return;

    const stagingName = meta.stagingPm2Name || meta.pm2Name;
    const runner = (meta.runner ?? row.runner ?? 'pm2') as 'pm2' | 'docker';
    const logs = stagingName
      ? await captureRuntimeLogs(stagingName, runner)
      : '(runtime sem nome)';

    try {
      await runCoreAbortZeroDowntime(this.config, meta.projectSlug, meta.branch, meta);
    } catch (e) {
      const abortErr = e instanceof Error ? e.message : String(e);
      this.log.warn(
        `Abort ZD staging failed (${meta.projectSlug}/${meta.branch}): ${abortErr}`,
      );
    }

    row.lastDeployError = appendRuntimeLogsToError(message, logs);
    row.zeroDowntimeInProgress = false;
    await this.repo.save(row);
    // Keep status active — previous version still serving.
    this.discordNotifications.notifyStatusChangeSafe({
      instanceId: row.id,
      oldStatus: 'active',
      newStatus: 'error',
    });
  }

  async updateZeroDowntimeEnabled(
    id: string,
    enabled: boolean,
  ): Promise<InstanceListItem> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) {
      throw new NotFoundException(`Instância "${id}" não encontrada`);
    }
    if (row.project.zeroDowntimeEnabled) {
      throw new BadRequestException(
        'Zero-downtime is forced by the project and cannot be changed per instance.',
      );
    }
    if (enabled && !projectHasHealthCheck(row.project)) {
      throw new BadRequestException(
        'Zero-downtime requires a health check path on the project.',
      );
    }
    row.zeroDowntimeEnabled = enabled;
    await this.repo.save(row);
    const maps = await this.fetchRuntimeMaps();
    const fresh = await this.repo.findOne({ where: { id }, relations: ['project'] });
    return this.buildListItem(fresh as PreviewInstance, maps);
  }

  async finalizeDeploySuccess(meta: DeployMeta): Promise<PreviewInstance> {
    return this.awaitHealthCheckAndFinalize(meta);
  }

  private async finalizeHealthCheckFailure(
    projectSlug: string,
    branch: string,
    meta: DeployMeta,
    url: string,
    expectedStatus: number,
    timeoutMinutes: number,
    lastProbe: string,
  ): Promise<void> {
    const project = await this.projects.getBySlug(projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branch },
    });
    if (!row) return;

    const message =
      `Health check não respondeu HTTP ${expectedStatus} em ${timeoutMinutes} min.\n` +
      `URL: ${url}\n` +
      `Última tentativa: ${lastProbe}`;

    // Sai de deploying antes de pause/logs: nginx reload ou pm2 logs não podem
    // deixar a instância presa nesse status.
    row.lastDeployError = message;
    row.idleSleep = false;
    row.zeroDowntimeInProgress = false;
    await this.repo.save(row);
    if (row.status !== 'error') {
      await this.setStatus(row, 'error');
    }

    const runtimeName = meta.pm2Name || row.pm2Name;
    const runner = (meta.runner ?? row.runner ?? 'pm2') as 'pm2' | 'docker';
    try {
      await Promise.race([
        runCorePauseScript(this.config, projectSlug, branch),
        sleep(30_000).then(() => {
          throw new Error('timeout pausando runtime após health check');
        }),
      ]);
    } catch (e) {
      const pauseErr = e instanceof Error ? e.message : String(e);
      this.log.warn(`Pause após health check falhou (${projectSlug}/${branch}): ${pauseErr}`);
    }

    if (runtimeName) {
      const logs = await Promise.race([
        captureRuntimeLogs(runtimeName, runner),
        sleep(15_000).then(() => '(timeout ao capturar logs)'),
      ]);
      const fresh = await this.repo.findOne({ where: { id: row.id } });
      if (fresh) {
        fresh.lastDeployError = appendRuntimeLogsToError(message, logs);
        await this.repo.save(fresh);
      }
    }

    await this.processWaitingQueue();
  }

  async finalizeDeployError(
    projectSlug: string,
    branch: string,
    deployError: string,
  ): Promise<void> {
    try {
      const project = await this.projects.getBySlug(projectSlug);
      const row = await this.repo.findOne({
        where: { projectId: project.id, branch },
      });
      if (!row) return;

      const interruptKey = this.deployInterruptKey(projectSlug, branch);
      if (this.suppressDeployFinalize.has(interruptKey)) {
        this.log.log(`Deploy finalize ignorado (${interruptKey}): cancel ou restart`);
        return;
      }

      // Shell failed during ZD staging — keep previous version active.
      if (row.zeroDowntimeInProgress && row.status === 'active') {
        const message =
          `Zero-downtime deploy failed while building the new version.\n` +
          `The previous version is still serving traffic.\n\n${deployError}`;
        row.lastDeployError = message;
        row.zeroDowntimeInProgress = false;
        await this.repo.save(row);
        this.discordNotifications.notifyStatusChangeSafe({
          instanceId: row.id,
          oldStatus: 'active',
          newStatus: 'error',
        });
        return;
      }

      row.lastDeployError = deployError;
      row.zeroDowntimeInProgress = false;
      await this.repo.save(row);
      await this.setStatus(row, 'error');
    } catch {
      /* ignore */
    }
  }

  /**
   * Enfileira deploys para instâncias waiting enquanto houver vaga livre
   * (max - occupied). O worker reserva o slot atomicamente ao processar o job.
   */
  async processWaitingQueue(): Promise<void> {
    const max = await this.settings.getMaxActiveInstances();
    const occupied = await this.countOccupiedSlots();
    const free = max - occupied;
    if (free <= 0) return;

    const waiting = await this.repo.find({
      where: { status: 'waiting' },
      relations: ['project'],
      order: { createdAt: 'ASC' },
      take: free,
    });

    for (const next of waiting) {
      if (!next.project) continue;
      await this.enqueueRedeployJob(
        next.project.slug,
        next.branch,
        next.project.gitUrl,
      );
    }
    if (waiting.length > 0) {
      this.log.log(
        `Waiting queue: enfileirados ${waiting.length} deploy(s) (${free} vaga(s) livre(s))`,
      );
    }
  }

  async upsertAfterDeploy(meta: DeployMeta): Promise<PreviewInstance> {
    return this.finalizeDeploySuccess(meta);
  }

  async removeByProjectSlugAndBranch(
    projectSlug: string,
    branch: string,
  ): Promise<void> {
    try {
      const project = await this.projects.getBySlug(projectSlug);
      const row = await this.repo.findOne({
        where: { projectId: project.id, branch },
      });
      if (row) {
        await this.appendEvent(row.id, row.status, 'deleted');
        await this.repo.delete({ id: row.id });
      }
    } catch (e) {
      if (e instanceof NotFoundException) {
        return;
      }
      throw e;
    }
    await this.processWaitingQueue();
  }

  /**
   * Remove a instância (destroy do runtime + remoção do registro no banco).
   * - Se existir, executa `core/bin/destroy.sh <projectSlug> <branch>`
   * - Registra evento `deleted` e remove a linha
   * - Processa a fila waiting ao liberar vaga
   */
  async destroyInstanceById(
    id: string,
    options?: { processQueue?: boolean },
  ): Promise<void> {
    const row = await this.repo.findOne({ where: { id }, relations: ['project'] });
    if (!row || !row.project) {
      throw new NotFoundException(`Instância "${id}" não encontrada`);
    }

    const coreDir =
      this.config.get<string>('PREVIA_CORE_DIR') ||
      join(__dirname, '..', '..', '..', 'core');
    const workRoot = this.config.get<string>('PREVIA_WORK_ROOT');
    if (!workRoot) {
      throw new Error('PREVIA_WORK_ROOT não configurado');
    }
    const binDir = join(coreDir, 'bin');
    const env = { ...process.env, PREVIA_WORK_ROOT: workRoot };
    const script = join(binDir, 'destroy.sh');

    await execFileAsync(script, [row.project.slug, row.branch], { env });
    await this.appendEvent(row.id, row.status, 'deleted');
    await this.repo.delete({ id: row.id });
    if (options?.processQueue !== false) {
      await this.processWaitingQueue();
    }
  }

  /** Busca o estado de runtime (pm2 + docker) em paralelo. */
  async fetchRuntimeMaps(): Promise<RuntimeMaps> {
    const [pm2, docker, clickupToken] = await Promise.all([
      fetchPm2ByName(this.config),
      fetchDockerByName(this.config),
      this.settings.getValue(CLICKUP_API_TOKEN_KEY),
    ]);
    return {
      pm2,
      docker,
      clickupConfigured: !!clickupToken?.trim(),
    };
  }

  /** Resolve o runtime da instância conforme o runner gravado no banco. */
  private resolveRuntime(r: PreviewInstance, maps: RuntimeMaps): RuntimeInfo {
    if (r.runner === 'docker') {
      const d = maps.docker.get(r.pm2Name);
      return {
        online: d?.running ?? false,
        status: d?.status ?? null,
        monit: null,
      };
    }
    const p = maps.pm2.get(r.pm2Name);
    return {
      online: !!p && p.status === 'online',
      status: p?.status ?? null,
      monit: p?.monit ?? null,
    };
  }

  private buildListItem(r: PreviewInstance, maps: RuntimeMaps): InstanceListItem {
    const runtime = this.resolveRuntime(r, maps);
    const base = r.project?.serverUrl?.trim();
    const previewUrl =
      base && r.project?.slug && r.branchSlug
        ? `${base.replace(/\/+$/, '')}/${previewUriPath(r.project.slug, r.branch)}/`
        : null;
    const project = r.project;
    const activeExpiresAt =
      project != null ? computeActiveExpiresAt(r, project) : null;
    const existenceExpiresAt =
      project != null ? computeExistenceExpiresAt(r, project) : null;
    const hasActiveLifetimeLimit =
      project != null &&
      lifetimeDurationMs(
        project.maxActiveLifetimeDays,
        project.maxActiveLifetimeHours,
      ) != null;
    const hasExistenceLifetimeLimit =
      project != null &&
      lifetimeDurationMs(
        project.maxExistenceLifetimeDays,
        project.maxExistenceLifetimeHours,
      ) != null;
    return {
      id: r.id,
      projectId: r.projectId,
      projectSlug: r.project?.slug ?? '',
      projectServerUrl: r.project?.serverUrl ?? null,
      branch: r.branch,
      branchSlug: r.branchSlug,
      pm2Name: r.pm2Name,
      runtimeName: r.pm2Name,
      runner: r.runner ?? 'pm2',
      port: r.port,
      status: r.status,
      runtimeOnline: runtime.online,
      runtimeStatus: runtime.status,
      pm2Online: runtime.online,
      active: runtime.online,
      pm2Status: runtime.status,
      monit: runtime.monit ?? null,
      previewUrl,
      lastDeployError: r.lastDeployError,
      idleSleep: !!r.idleSleep && r.status === 'paused',
      activeExpiresAt,
      existenceExpiresAt,
      hasActiveLifetimeLimit,
      hasExistenceLifetimeLimit,
      envVars: normalizeEnvVars(r.envVars),
      projectEnvVars: normalizeEnvVars(r.project?.envVars),
      clickupTaskId: r.clickupTaskId ?? null,
      clickupTaskUrl: r.clickupTaskUrl ?? null,
      clickupTaskStatus: r.clickupTaskStatus ?? null,
      clickupManualLink: !!r.clickupManualLink,
      clickupRelatedTaskIds: Array.isArray(r.clickupRelatedTaskIds)
        ? r.clickupRelatedTaskIds.filter((id): id is string => typeof id === 'string')
        : [],
      clickupConfigured: maps.clickupConfigured,
      zeroDowntimeEnabled: !!r.zeroDowntimeEnabled,
      projectZeroDowntimeEnabled: !!r.project?.zeroDowntimeEnabled,
      zeroDowntimeEffective: effectiveZeroDowntime(
        { zeroDowntimeEnabled: !!r.project?.zeroDowntimeEnabled },
        r,
      ),
      zeroDowntimeInProgress: !!r.zeroDowntimeInProgress,
      projectHealthCheckConfigured: projectHasHealthCheck(
        r.project ?? { healthCheckPath: null },
      ),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  async findAllForApi(
    maps: RuntimeMaps,
  ): Promise<InstanceListItem[]> {
    const rows = await this.repo.find({
      relations: ['project'],
      order: { updatedAt: 'DESC' },
    });
    return rows.map((r) => this.buildListItem(r, maps));
  }

  async findOneForApi(id: string, maps: RuntimeMaps): Promise<InstanceListItem> {
    await this.clickupNotifications.refreshInstanceTaskInfo(id);
    const r = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!r) {
      throw new NotFoundException(`Instância "${id}" não encontrada`);
    }
    return this.buildListItem(r, maps);
  }

  async updateClickupTaskLink(
    id: string,
    clickupTaskUrl: string | null,
  ): Promise<InstanceListItem> {
    await this.clickupNotifications.linkInstanceTask(id, clickupTaskUrl);
    const maps = await this.fetchRuntimeMaps();
    return this.findOneForApi(id, maps);
  }

  async linkClickupTaskFromBranch(id: string): Promise<InstanceListItem> {
    await this.clickupNotifications.linkInstanceTaskFromBranch(id);
    const maps = await this.fetchRuntimeMaps();
    return this.findOneForApi(id, maps);
  }

  /**
   * Resolve ClickUp tasks from branch names for every instance in the project.
   * Skips manual links and branches without a recognizable task id. Does not post comments.
   */
  async linkClickupFromBranchForProject(projectId: string): Promise<{
    linked: number;
    skipped: number;
    failed: number;
  }> {
    const token = (await this.settings.getValue(CLICKUP_API_TOKEN_KEY))?.trim();
    if (!token) {
      throw new BadRequestException(
        'Configure o token ClickUp em Settings antes de vincular as tarefas.',
      );
    }

    const rows = await this.findAllByProjectId(projectId);
    let linked = 0;
    let skipped = 0;
    let failed = 0;

    for (const row of rows) {
      if (row.clickupManualLink) {
        skipped++;
        continue;
      }
      if (!extractClickupTaskId(row.branch)) {
        skipped++;
        continue;
      }
      try {
        await this.clickupNotifications.linkInstanceTaskFromBranch(row.id);
        linked++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message : String(e);
        this.log.warn(`ClickUp link from branch ${row.branch} (${row.id}): ${msg}`);
      }
    }

    return { linked, skipped, failed };
  }

  async findEntityById(id: string): Promise<PreviewInstance | null> {
    return this.repo.findOne({ where: { id } });
  }

  async pauseInstance(
    id: string,
    options?: { processQueue?: boolean },
  ): Promise<InstanceListItem> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) throw new NotFoundException();
    if (row.status !== 'active') {
      throw new BadRequestException('Só é possível pausar instâncias ativas');
    }
    await runCorePauseScript(this.config, row.project.slug, row.branch);
    row.idleSleep = false;
    await this.repo.save(row);
    await this.setStatus(row, 'paused');
    if (options?.processQueue !== false) {
      await this.processWaitingQueue();
    }
    const maps = await this.fetchRuntimeMaps();
    const fresh = await this.repo.findOne({ where: { id }, relations: ['project'] });
    return this.buildListItem(fresh as PreviewInstance, maps);
  }

  /**
   * Idle sleep: para runtime e aponta nginx para /internal/wake (sem liberar checkout).
   */
  async sleepInstanceForIdle(id: string): Promise<void> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) throw new NotFoundException();
    if (row.status !== 'active') return;
    await runCoreSleepScript(this.config, row.project.slug, row.branch);
    await this.cancelPendingDeployJob(row.project.slug, row.branch);
    row.idleSleep = true;
    // Mantém row.port: a porta continua reservada no core (${name}.port) durante o sleep.
    await this.repo.save(row);
    await this.setStatus(row, 'paused');
  }

  private activityLogPath(projectSlug: string, branchSlug: string): string {
    const workRoot =
      this.config.get<string>('PREVIA_WORK_ROOT') ||
      this.config.get<string>('DEPLOYER_WORK_ROOT') ||
      join(process.env.HOME || '/tmp', '.local/share/previa');
    const previaState = join(workRoot, '.previa-state');
    const legacyState = join(workRoot, '.deployer-state');
    const stateDir = existsSync(previaState)
      ? previaState
      : existsSync(legacyState)
        ? legacyState
        : previaState;
    return join(stateDir, 'activity', `${projectSlug}-${branchSlug}.log`);
  }

  private async lastActivityMs(row: PreviewInstance): Promise<number> {
    const path = this.activityLogPath(row.project.slug, row.branchSlug);
    try {
      const st = await stat(path);
      return st.mtimeMs;
    } catch {
      return (row.activatedAt ?? row.updatedAt).getTime();
    }
  }

  async awakeInstance(id: string): Promise<InstanceListItem> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) throw new NotFoundException();
    if (row.status !== 'paused' || !row.idleSleep) {
      throw new BadRequestException(
        'Só é possível acordar instâncias em idle sleep (use Activate / redeploy para pause manual)',
      );
    }
    await this.ensureAwake(row.project.slug, row.branchSlug);
    const maps = await this.fetchRuntimeMaps();
    const fresh = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    return this.buildListItem(fresh as PreviewInstance, maps);
  }

  /**
   * Acorda instância em idle sleep (resume PM2 sem rebuild). Pedidos
   * concorrentes para a mesma branch compartilham o mesmo job; wakes de
   * branches distintas entram numa fila com concorrência limitada por
   * PREVIA_DEPLOY_CONCURRENCY; cada job só termina quando a instância está
   * active (inclui health check, se configurado).
   */
  async ensureAwake(projectSlug: string, branchSlug: string): Promise<void> {
    const key = `${projectSlug}/${branchSlug}`;
    const queued = this.wakeQueue.pendingCount;
    if (queued > 0) {
      this.log.log(
        `Wake ${key} enfileirado (~${queued + 1} na fila, concurrency=${this.wakeQueue.activeJobs + this.wakeQueue.pendingCount})`,
      );
    }
    await this.wakeQueue.enqueue(key, () => this.doWake(projectSlug, branchSlug));
  }

  private async doWake(projectSlug: string, branchSlug: string): Promise<void> {
    const project = await this.projects.getBySlug(projectSlug);
    const row = await this.repo.findOne({
      where: { projectId: project.id, branchSlug },
      relations: ['project'],
    });
    if (!row) {
      throw new NotFoundException(
        `Instância ${projectSlug}/${branchSlug} não encontrada`,
      );
    }
    if (row.status === 'active') {
      return;
    }
    if (row.status === 'deploying') {
      // Espera breve se já há deploy em andamento.
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const fresh = await this.repo.findOne({ where: { id: row.id } });
        if (fresh?.status === 'active') return;
        if (fresh?.status === 'error') {
          throw new BadRequestException(
            fresh.lastDeployError || 'Deploy falhou durante wake',
          );
        }
      }
      throw new BadRequestException('Timeout aguardando deploy durante wake');
    }
    if (row.status !== 'paused' || !row.idleSleep) {
      throw new BadRequestException(
        'Instância não está em idle sleep (use Activate no dashboard)',
      );
    }

    const reserved = await this.reserveDeployOrQueue(projectSlug, row.branch);
    if (reserved === 'queued') {
      throw new BadRequestException(
        `Sem slot livre para wake (max active atingido)`,
      );
    }

    try {
      const appEnv = await this.resolveDeployAppEnv(projectSlug, row.branch);
      if ((row.runner || 'pm2') === 'pm2') {
        const meta = await runCoreResumeScript(
          this.config,
          projectSlug,
          row.branch,
          appEnv,
        );
        await this.awaitHealthCheckAndFinalize(meta);
      } else {
        // Docker: sem resume rápido — redeploy completo.
        const meta = await runCoreDeployScript(
          this.config,
          projectSlug,
          project.gitUrl,
          row.branch,
          undefined,
          appEnv,
        );
        await this.awaitHealthCheckAndFinalize(meta);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.includes('Health check timeout')) {
        await this.finalizeDeployError(projectSlug, row.branch, msg);
      }
      throw e;
    }
  }

  async activateOrRedeployInstance(id: string): Promise<InstanceListItem> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    if (!row?.project) throw new NotFoundException();

    if (
      !['active', 'waiting', 'paused', 'error'].includes(row.status)
    ) {
      throw new BadRequestException(
        `Estado "${row.status}" não suporta ativação forçada agora`,
      );
    }

    row.lastDeployError = null;
    await this.repo.save(row);

    const reserved = await this.reserveDeployOrQueue(
      row.project.slug,
      row.branch,
    );
    if (reserved !== 'queued') {
      await this.enqueueRedeployJob(
        row.project.slug,
        row.branch,
        row.project.gitUrl,
        { forceFullDeploy: true },
      );
    }

    const maps = await this.fetchRuntimeMaps();
    const fresh = await this.repo.findOne({
      where: { id },
      relations: ['project'],
    });
    return this.buildListItem(fresh as PreviewInstance, maps);
  }
  async findAllByProjectId(projectId: string): Promise<PreviewInstance[]> {
    return this.repo.find({
      where: { projectId },
      relations: ['project'],
      order: { updatedAt: 'DESC' },
    });
  }

  async destroyAllForProject(projectId: string): Promise<{
    destroyed: number;
    failed: number;
  }> {
    const rows = await this.findAllByProjectId(projectId);
    let destroyed = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await this.destroyInstanceById(row.id);
        destroyed++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message : String(e);
        this.log.warn(`destroy ${row.id}: ${msg}`);
      }
    }
    return { destroyed, failed };
  }

  async pauseAllActiveForProject(projectId: string): Promise<{
    paused: number;
    skipped: number;
    failed: number;
  }> {
    const rows = await this.findAllByProjectId(projectId);
    let paused = 0;
    let skipped = 0;
    let failed = 0;
    for (const row of rows) {
      if (row.status !== 'active') {
        skipped++;
        continue;
      }
      try {
        await this.pauseInstance(row.id, { processQueue: false });
        paused++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message : String(e);
        this.log.warn(`pause ${row.id}: ${msg}`);
      }
    }
    if (paused > 0) {
      await this.processWaitingQueue();
    }
    return { paused, skipped, failed };
  }

  /** Idle sleep em todas as instâncias active do projeto (nginx → wake). */
  async sleepAllActiveForProject(projectId: string): Promise<{
    slept: number;
    skipped: number;
    failed: number;
  }> {
    const rows = await this.findAllByProjectId(projectId);
    let slept = 0;
    let skipped = 0;
    let failed = 0;
    for (const row of rows) {
      if (row.status !== 'active') {
        skipped++;
        continue;
      }
      try {
        await this.sleepInstanceForIdle(row.id);
        slept++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message : String(e);
        this.log.warn(`idle sleep ${row.id}: ${msg}`);
      }
    }
    if (slept > 0) {
      await this.processWaitingQueue();
    }
    return { slept, skipped, failed };
  }

  /** Resume idle-slept instances one at a time (serial wake queue). */
  async awakeAllIdleForProject(projectId: string): Promise<{
    awoken: number;
    skipped: number;
    failed: number;
  }> {
    const rows = await this.findAllByProjectId(projectId);
    let awoken = 0;
    let skipped = 0;
    let failed = 0;
    for (const row of rows) {
      if (row.status !== 'paused' || !row.idleSleep || !row.project) {
        skipped++;
        continue;
      }
      try {
        await this.ensureAwake(row.project.slug, row.branchSlug);
        awoken++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message : String(e);
        this.log.warn(
          `awake ${row.project.slug}/${row.branchSlug}: ${msg}`,
        );
      }
    }
    return { awoken, skipped, failed };
  }

  async restartAllForProject(projectId: string): Promise<{
    restarted: number;
    skipped: number;
    failed: number;
  }> {
    const rows = await this.findAllByProjectId(projectId);
    let restarted = 0;
    let skipped = 0;
    let failed = 0;
    for (const row of rows) {
      if (!['active', 'paused', 'waiting', 'error'].includes(row.status)) {
        skipped++;
        continue;
      }
      try {
        await this.activateOrRedeployInstance(row.id);
        restarted++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message : String(e);
        this.log.warn(`restart ${row.id}: ${msg}`);
      }
    }
    return { restarted, skipped, failed };
  }

  /**
   * Pausa instâncias ativas além do limite de tempo ativo do projeto e remove
   * instâncias além do limite de existência (destroy + checkout em disco).
   * Também aplica idle sleep (idlePauseMinutes) quando configurado.
   * Chamado pelo scheduler a cada minuto.
   */
  async enforceLifetimeLimits(): Promise<{
    paused: number;
    destroyed: number;
    idleSlept: number;
  }> {
    const rows = await this.repo.find({ relations: ['project'] });
    const now = Date.now();
    let paused = 0;
    let destroyed = 0;
    let idleSlept = 0;

    for (const row of rows) {
      if (!row.project) continue;
      const project = row.project;

      const existenceMs = lifetimeDurationMs(
        project.maxExistenceLifetimeDays,
        project.maxExistenceLifetimeHours,
      );
      if (existenceMs != null) {
        const age = now - row.createdAt.getTime();
        if (age >= existenceMs) {
          try {
            await this.destroyInstanceById(row.id, { processQueue: false });
            destroyed++;
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.log.warn(
              `Lifetime destroy ${row.project.slug}/${row.branch}: ${msg}`,
            );
          }
          continue;
        }
      }

      if (row.status !== 'active') continue;

      const activeMs = lifetimeDurationMs(
        project.maxActiveLifetimeDays,
        project.maxActiveLifetimeHours,
      );
      if (activeMs != null) {
        const activeSince = (row.activatedAt ?? row.updatedAt).getTime();
        if (now - activeSince >= activeMs) {
          try {
            await this.pauseInstance(row.id, { processQueue: false });
            paused++;
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.log.warn(
              `Lifetime pause ${row.project.slug}/${row.branch}: ${msg}`,
            );
          }
          continue;
        }
      }

      const idleMin = project.idlePauseMinutes;
      if (idleMin != null && idleMin > 0) {
        try {
          const last = await this.lastActivityMs(row);
          if (now - last >= idleMin * 60_000) {
            await this.sleepInstanceForIdle(row.id);
            idleSlept++;
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          this.log.warn(
            `Idle sleep ${row.project.slug}/${row.branch}: ${msg}`,
          );
        }
      }
    }

    if (idleSlept > 0 || paused > 0 || destroyed > 0) {
      await this.processWaitingQueue();
    }

    return { paused, destroyed, idleSlept };
  }
}
