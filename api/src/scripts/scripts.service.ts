import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { homedir } from 'os';
import { join } from 'path';
import { Repository } from 'typeorm';
import {
  isEnvVarsMap,
  normalizeEnvVars,
  type EnvVarsMap,
} from '../common/env-vars.util';
import { TestScript, type TestScriptRunStatus } from '../entities/test-script.entity';
import { runTypeScriptScript } from './script-exec.helper';

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_SOURCE = 200_000;

export type ScriptListItem = {
  id: string;
  slug: string;
  label: string;
  lastRunStatus: TestScriptRunStatus;
  lastRunExitCode: number | null;
  lastRunStartedAt: Date | null;
  lastRunFinishedAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
};

export type ScriptDetail = ScriptListItem & {
  source: string;
  envVars: EnvVarsMap;
  lastRunOutput: string | null;
  lastRunError: string | null;
};

@Injectable()
export class ScriptsService implements OnModuleInit {
  private readonly log = new Logger(ScriptsService.name);
  private readonly running = new Set<string>();

  constructor(
    @InjectRepository(TestScript)
    private readonly repo: Repository<TestScript>,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    const stuck = await this.repo.find({ where: { lastRunStatus: 'running' } });
    for (const row of stuck) {
      row.lastRunStatus = 'error';
      row.lastRunError = 'API restarted during script run';
      row.lastRunFinishedAt = new Date();
      await this.repo.save(row);
    }
  }

  private workRoot(): string {
    return (
      this.config.get<string>('PREVIA_WORK_ROOT')?.trim() ||
      join(homedir(), '.local/share/previa')
    );
  }

  private timeoutMs(): number {
    const raw = this.config.get<string>('PREVIA_SCRIPT_TIMEOUT_MS');
    const n = raw ? Number(raw) : DEFAULT_TIMEOUT_MS;
    return Number.isFinite(n) && n >= 5_000 ? n : DEFAULT_TIMEOUT_MS;
  }

  private toListItem(row: TestScript): ScriptListItem {
    return {
      id: row.id,
      slug: row.slug,
      label: row.label,
      lastRunStatus: row.lastRunStatus,
      lastRunExitCode: row.lastRunExitCode,
      lastRunStartedAt: row.lastRunStartedAt,
      lastRunFinishedAt: row.lastRunFinishedAt,
      updatedAt: row.updatedAt,
      createdAt: row.createdAt,
    };
  }

  toDetail(row: TestScript): ScriptDetail {
    return {
      ...this.toListItem(row),
      source: row.source,
      envVars: normalizeEnvVars(row.envVars),
      lastRunOutput: row.lastRunOutput,
      lastRunError: row.lastRunError,
    };
  }

  async list(): Promise<ScriptListItem[]> {
    const rows = await this.repo.find({ order: { slug: 'ASC' } });
    return rows.map((r) => this.toListItem(r));
  }

  async get(id: string): Promise<ScriptDetail> {
    return this.toDetail(await this.require(id));
  }

  async create(input: {
    slug: string;
    label?: string;
    source: string;
    envVars?: unknown;
  }): Promise<ScriptDetail> {
    const slug = input.slug.trim();
    const existing = await this.repo.findOne({ where: { slug } });
    if (existing) {
      throw new ConflictException(`Já existe um script com slug "${slug}"`);
    }
    const source = this.parseSource(input.source);
    const row = this.repo.create({
      slug,
      label: input.label?.trim() || slug,
      source,
      envVars: this.parseEnv(input.envVars),
      lastRunStatus: 'idle',
    });
    return this.toDetail(await this.repo.save(row));
  }

  async update(
    id: string,
    patch: { label?: string; source?: string; envVars?: unknown },
  ): Promise<ScriptDetail> {
    const row = await this.require(id);
    if (row.lastRunStatus === 'running') {
      throw new BadRequestException('Não é possível editar um script em execução');
    }
    if (patch.label !== undefined) row.label = patch.label.trim() || row.slug;
    if (patch.source !== undefined) row.source = this.parseSource(patch.source);
    if (patch.envVars !== undefined) row.envVars = this.parseEnv(patch.envVars);
    return this.toDetail(await this.repo.save(row));
  }

  async remove(id: string): Promise<{ ok: true }> {
    const row = await this.require(id);
    if (row.lastRunStatus === 'running' || this.running.has(id)) {
      throw new BadRequestException('Não é possível remover um script em execução');
    }
    await this.repo.remove(row);
    return { ok: true };
  }

  async logs(id: string): Promise<{
    status: TestScriptRunStatus;
    output: string;
    exitCode: number | null;
    error: string | null;
  }> {
    const row = await this.require(id);
    return {
      status: row.lastRunStatus,
      output: row.lastRunOutput ?? '',
      exitCode: row.lastRunExitCode,
      error: row.lastRunError,
    };
  }

  async run(id: string): Promise<ScriptDetail> {
    const row = await this.require(id);
    if (row.lastRunStatus === 'running' || this.running.has(id)) {
      throw new ConflictException('Este script já está em execução');
    }
    this.running.add(id);
    row.lastRunStatus = 'running';
    row.lastRunOutput = `[previa] Starting ${row.slug}…\n`;
    row.lastRunExitCode = null;
    row.lastRunError = null;
    row.lastRunStartedAt = new Date();
    row.lastRunFinishedAt = null;
    await this.repo.save(row);

    void this.execute(row.id).finally(() => this.running.delete(id));
    return this.toDetail(row);
  }

  private async execute(id: string) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) return;
    try {
      const result = await runTypeScriptScript({
        workRoot: this.workRoot(),
        slug: row.slug,
        source: row.source,
        envVars: normalizeEnvVars(row.envVars),
        timeoutMs: this.timeoutMs(),
        onOutput: async (output) => {
          await this.repo.update({ id }, { lastRunOutput: output });
        },
      });
      const fresh = await this.repo.findOne({ where: { id } });
      if (!fresh) return;
      fresh.lastRunOutput = result.output;
      fresh.lastRunExitCode = result.exitCode;
      fresh.lastRunFinishedAt = new Date();
      if (result.timedOut) {
        fresh.lastRunStatus = 'error';
        fresh.lastRunError = 'Timed out';
      } else if (result.exitCode === 0) {
        fresh.lastRunStatus = 'success';
        fresh.lastRunError = null;
      } else {
        fresh.lastRunStatus = 'error';
        fresh.lastRunError = `Exit code ${result.exitCode}`;
      }
      await this.repo.save(fresh);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.warn(`script ${row.slug}: ${msg}`);
      await this.repo.update(
        { id },
        {
          lastRunStatus: 'error',
          lastRunError: msg,
          lastRunFinishedAt: new Date(),
          lastRunOutput: `${row.lastRunOutput ?? ''}\n[previa] ${msg}\n`,
        },
      );
    }
  }

  private async require(id: string): Promise<TestScript> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException();
    return row;
  }

  private parseSource(value: string): string {
    const source = value ?? '';
    if (!source.trim()) {
      throw new BadRequestException('O código do script não pode ficar vazio');
    }
    if (source.length > MAX_SOURCE) {
      throw new BadRequestException('O script excede o tamanho máximo');
    }
    return source;
  }

  private parseEnv(value: unknown): EnvVarsMap {
    if (value == null) return {};
    if (!isEnvVarsMap(value)) {
      throw new BadRequestException('envVars deve ser um mapa KEY → string');
    }
    return normalizeEnvVars(value);
  }
}
