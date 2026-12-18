import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AmplifyClickupComment } from '../entities/amplify-clickup-comment.entity';
import { PreviewInstance } from '../entities/preview-instance.entity';
import {
  CLICKUP_API_TOKEN_KEY,
  CLICKUP_COMMENT_TEMPLATE_KEY,
  CLICKUP_TEAM_ID_KEY,
  SettingsService,
} from '../settings/settings.service';
import { buildPreviewUrl } from './discord-message.util';
import {
  DEFAULT_AMPLIFY_CLICKUP_COMMENT_TEMPLATE,
  DEFAULT_CLICKUP_COMMENT_TEMPLATE,
  extractClickupTaskId,
  extractRelatedNativeTaskIds,
  isClickupCustomTaskId,
  mergeClickupSearchIds,
  normalizeClickupTaskId,
  parseClickupTaskRef,
  renderClickupCommentTemplate,
} from './clickup-task.util';

const CLICKUP_API = 'https://api.clickup.com/api/v2';
const MAX_RELATED_TASK_RESOLVES = 20;

export type ClickupTaskSnapshot = {
  id: string;
  customId: string | null;
  name: string | null;
  status: string | null;
  url: string | null;
  /** Searchable related ids (custom + native), excluding the primary task. */
  relatedTaskIds: string[];
};

@Injectable()
export class ClickupNotificationsService {
  private readonly log = new Logger(ClickupNotificationsService.name);

  constructor(
    @InjectRepository(PreviewInstance)
    private readonly instances: Repository<PreviewInstance>,
    @InjectRepository(AmplifyClickupComment)
    private readonly amplifyComments: Repository<AmplifyClickupComment>,
    private readonly settings: SettingsService,
  ) {}

  notifyPreviewReadySafe(instanceId: string): void {
    void this.notifyPreviewReady(instanceId).catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.warn(`ClickUp comment failed (${instanceId}): ${msg}`);
    });
  }

  /**
   * Comment on the ClickUp task matching an Amplify branch with its preview URL.
   * Idempotent per branch name (see AmplifyClickupComment).
   */
  async notifyAmplifyBranchReady(input: {
    branchName: string;
    previewUrl: string;
    taskId?: string | null;
    lastJobId?: string | null;
    appName?: string | null;
  }): Promise<boolean> {
    const branchName = input.branchName.trim();
    const previewUrl = input.previewUrl.trim();
    if (!branchName || !previewUrl) return false;

    const token = (await this.settings.getValue(CLICKUP_API_TOKEN_KEY))?.trim();
    if (!token) return false;

    const existing = await this.amplifyComments.findOne({
      where: { branchName },
    });
    if (existing) return false;

    const taskId =
      input.taskId?.trim() || extractClickupTaskId(branchName) || null;
    if (!taskId) {
      this.log.debug(`ClickUp Amplify skip ${branchName}: no task id in branch name`);
      return false;
    }

    const teamId = (await this.settings.getValue(CLICKUP_TEAM_ID_KEY))?.trim();
    const template =
      (await this.settings.getValue(CLICKUP_COMMENT_TEMPLATE_KEY))?.trim() ||
      DEFAULT_AMPLIFY_CLICKUP_COMMENT_TEMPLATE;
    const commentText = renderClickupCommentTemplate(template, {
      branch_name: branchName,
      project_name: input.appName?.trim() || 'Amplify',
      preview_link: previewUrl,
      task_id: taskId,
    }).trim();
    if (!commentText) return false;

    const snapshot = await this.fetchTask(token, taskId, teamId);
    await this.createComment(token, snapshot.id, undefined, commentText);

    const row = this.amplifyComments.create({
      branchName,
      previewUrl,
      taskId: snapshot.customId || snapshot.id,
      lastJobId: input.lastJobId?.trim() || null,
      commentedAt: new Date(),
    });
    await this.amplifyComments.save(row);
    this.log.log(
      `ClickUp Amplify comment posted on ${taskId} for branch ${branchName}`,
    );
    return true;
  }

  /** Allow a future host of the same branch name to notify ClickUp again. */
  async clearAmplifyBranchComment(branchName: string): Promise<void> {
    const name = branchName.trim();
    if (!name) return;
    await this.amplifyComments.delete({ branchName: name });
  }

  async notifyPreviewReady(instanceId: string): Promise<void> {
    const token = (await this.settings.getValue(CLICKUP_API_TOKEN_KEY))?.trim();
    if (!token) return;

    const teamId = (await this.settings.getValue(CLICKUP_TEAM_ID_KEY))?.trim();
    const row = await this.instances.findOne({
      where: { id: instanceId },
      relations: ['project'],
    });
    if (!row?.project) return;
    if (!row.project.clickupCommentsEnabled) return;
    if (row.clickupManualLink) return;
    if (row.clickupCommentedAt) return;
    if (row.status !== 'active') return;

    const taskId = extractClickupTaskId(row.branch);
    if (!taskId) {
      this.log.debug(`ClickUp skip ${row.branch}: no task id in branch name`);
      return;
    }

    const previewLink = buildPreviewUrl(row.project, row.branch, row.branchSlug);
    if (!previewLink) {
      this.log.debug(`ClickUp skip ${row.branch}: no public preview URL`);
      return;
    }

    const template =
      (await this.settings.getValue(CLICKUP_COMMENT_TEMPLATE_KEY))?.trim() ||
      DEFAULT_CLICKUP_COMMENT_TEMPLATE;
    const commentText = renderClickupCommentTemplate(template, {
      branch_name: row.branch,
      project_name: row.project.slug,
      preview_link: previewLink,
      task_id: taskId,
    }).trim();
    if (!commentText) return;

    const snapshot = await this.fetchTask(token, taskId, teamId);
    await this.createComment(token, snapshot.id, undefined, commentText);

    this.applyTaskSnapshot(row, snapshot);
    row.clickupCommentedAt = new Date();
    await this.instances.save(row);
    this.log.log(`ClickUp comment posted on ${taskId} for ${row.project.slug}/${row.branch}`);
  }

  /**
   * Manual link from pasted ClickUp URL/id. Stores link + status; never posts a comment.
   * Pass null/empty to clear the override (auto branch matching can comment again later).
   */
  async linkInstanceTask(
    instanceId: string,
    urlOrId: string | null,
  ): Promise<PreviewInstance> {
    const row = await this.instances.findOne({
      where: { id: instanceId },
      relations: ['project'],
    });
    if (!row) {
      throw new BadRequestException('Instância não encontrada');
    }

    const trimmed = urlOrId?.trim() ?? '';
    if (!trimmed) {
      row.clickupTaskId = null;
      row.clickupTaskUrl = null;
      row.clickupTaskStatus = null;
      row.clickupRelatedTaskIds = [];
      row.clickupManualLink = false;
      return this.instances.save(row);
    }

    const taskRef = parseClickupTaskRef(trimmed);
    if (!taskRef) {
      throw new BadRequestException(
        'URL ou ID ClickUp inválido. Use um link app.clickup.com/t/… ou um ID (ex.: PROJ-123).',
      );
    }

    const token = (await this.settings.getValue(CLICKUP_API_TOKEN_KEY))?.trim();
    if (!token) {
      throw new BadRequestException(
        'Configure o token ClickUp em Settings antes de vincular a tarefa.',
      );
    }
    const teamId = (await this.settings.getValue(CLICKUP_TEAM_ID_KEY))?.trim();
    const snapshot = await this.fetchTask(token, taskRef, teamId);

    this.applyTaskSnapshot(row, snapshot, {
      urlFallback: trimmed.startsWith('http') ? trimmed.split('?')[0] : null,
    });
    row.clickupManualLink = true;
    return this.instances.save(row);
  }

  /**
   * Resolve task from the branch name (custom id). Stores link + status as auto match
   * (not manual), without posting a comment.
   */
  async linkInstanceTaskFromBranch(instanceId: string): Promise<PreviewInstance> {
    const row = await this.instances.findOne({
      where: { id: instanceId },
      relations: ['project'],
    });
    if (!row) {
      throw new BadRequestException('Instância não encontrada');
    }

    const taskRef = extractClickupTaskId(row.branch);
    if (!taskRef) {
      throw new BadRequestException(
        `Branch "${row.branch}" não contém um ID de tarefa ClickUp (ex.: proj-4491 ou feature/PROJ-123).`,
      );
    }

    const token = (await this.settings.getValue(CLICKUP_API_TOKEN_KEY))?.trim();
    if (!token) {
      throw new BadRequestException(
        'Configure o token ClickUp em Settings antes de vincular a tarefa.',
      );
    }
    const teamId = (await this.settings.getValue(CLICKUP_TEAM_ID_KEY))?.trim();
    const snapshot = await this.fetchTask(token, taskRef, teamId);

    this.applyTaskSnapshot(row, snapshot);
    row.clickupManualLink = false;
    return this.instances.save(row);
  }

  /** Refresh cached status/url for display (detail view). No comment. */
  async refreshInstanceTaskInfo(instanceId: string): Promise<PreviewInstance | null> {
    const row = await this.instances.findOne({
      where: { id: instanceId },
      relations: ['project'],
    });
    if (!row) return null;

    const token = (await this.settings.getValue(CLICKUP_API_TOKEN_KEY))?.trim();
    if (!token) return row;

    const taskRef =
      row.clickupTaskId?.trim() ||
      (!row.clickupManualLink ? extractClickupTaskId(row.branch) : null);
    if (!taskRef) return row;

    try {
      const teamId = (await this.settings.getValue(CLICKUP_TEAM_ID_KEY))?.trim();
      const snapshot = await this.fetchTask(token, taskRef, teamId);
      this.applyTaskSnapshot(row, snapshot);
      return this.instances.save(row);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.debug(`ClickUp refresh failed (${instanceId}): ${msg}`);
      return row;
    }
  }

  private applyTaskSnapshot(
    row: PreviewInstance,
    snapshot: ClickupTaskSnapshot,
    opts?: { urlFallback?: string | null },
  ): void {
    row.clickupTaskId = snapshot.customId || snapshot.id;
    row.clickupTaskUrl = snapshot.url || opts?.urlFallback || row.clickupTaskUrl;
    row.clickupTaskStatus = snapshot.status;
    row.clickupRelatedTaskIds = snapshot.relatedTaskIds;
  }

  private clickupHeaders(token: string): Record<string, string> {
    return {
      Authorization: token,
      'Content-Type': 'application/json',
    };
  }

  private customIdQuery(teamId: string): string {
    const q = new URLSearchParams({
      custom_task_ids: 'true',
      team_id: teamId,
    });
    return `?${q.toString()}`;
  }

  private async listAuthorizedTeamIds(token: string): Promise<string[]> {
    const res = await fetch(`${CLICKUP_API}/team`, {
      headers: this.clickupHeaders(token),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new BadRequestException(
        `Não foi possível listar workspaces ClickUp (HTTP ${res.status}). Confira o token em Settings. ${body.slice(0, 160)}`,
      );
    }
    const json = (await res.json()) as {
      teams?: Array<{ id?: string | number }>;
    };
    return (json.teams ?? [])
      .map((t) => (t.id != null ? String(t.id) : ''))
      .filter(Boolean);
  }

  private parseTaskJson(
    json: {
      id?: string;
      custom_id?: string | null;
      name?: string;
      url?: string;
      status?: { status?: string } | string | null;
      linked_tasks?: Array<{ task_id?: string; link_id?: string }> | null;
      dependencies?: Array<{ task_id?: string; depends_on?: string }> | null;
    },
    fallbackId: string,
  ): ClickupTaskSnapshot & { relatedNativeIds: string[] } {
    const statusRaw = json.status;
    const status =
      typeof statusRaw === 'string'
        ? statusRaw
        : statusRaw && typeof statusRaw === 'object'
          ? statusRaw.status ?? null
          : null;
    const id = json.id || fallbackId;
    return {
      id,
      customId: json.custom_id ?? null,
      name: json.name ?? null,
      status,
      url: json.url ?? null,
      relatedTaskIds: [],
      relatedNativeIds: extractRelatedNativeTaskIds(json, id),
    };
  }

  private async fetchTaskOnce(
    token: string,
    taskId: string,
    teamId: string | undefined,
  ): Promise<
    | {
        ok: true;
        snapshot: ClickupTaskSnapshot & { relatedNativeIds: string[] };
      }
    | { ok: false; status: number; body: string }
  > {
    const custom = isClickupCustomTaskId(taskId);
    const query = custom && teamId ? this.customIdQuery(teamId) : '';
    const url = `${CLICKUP_API}/task/${encodeURIComponent(taskId)}${query}`;
    const res = await fetch(url, { headers: this.clickupHeaders(token) });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, status: res.status, body };
    }
    const json = (await res.json()) as {
      id?: string;
      custom_id?: string | null;
      name?: string;
      url?: string;
      status?: { status?: string } | string | null;
      linked_tasks?: Array<{ task_id?: string; link_id?: string }> | null;
      dependencies?: Array<{ task_id?: string; depends_on?: string }> | null;
    };
    return { ok: true, snapshot: this.parseTaskJson(json, taskId) };
  }

  /**
   * Resolve native related ids into searchable custom + native ids.
   * Failures for individual related tasks are ignored.
   */
  private async resolveRelatedSearchIds(
    token: string,
    primary: ClickupTaskSnapshot & { relatedNativeIds: string[] },
  ): Promise<string[]> {
    const nativeIds = primary.relatedNativeIds.slice(0, MAX_RELATED_TASK_RESOLVES);
    if (!nativeIds.length) return [];

    const relatedLabels: string[] = [];
    const concurrency = 5;
    for (let i = 0; i < nativeIds.length; i += concurrency) {
      const batch = nativeIds.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map(async (id) => {
          const result = await this.fetchTaskOnce(token, id, undefined);
          if (!result.ok) {
            return [id];
          }
          return mergeClickupSearchIds([
            result.snapshot.customId ?? '',
            result.snapshot.id,
          ]);
        }),
      );
      for (const labels of results) relatedLabels.push(...labels);
    }

    const primaryKeys = new Set(
      mergeClickupSearchIds([primary.customId ?? '', primary.id]).map((v) =>
        v.toLowerCase(),
      ),
    );
    return mergeClickupSearchIds(relatedLabels).filter(
      (id) => !primaryKeys.has(id.toLowerCase()),
    );
  }

  async fetchTask(
    token: string,
    taskId: string,
    teamId: string | undefined,
    options?: { includeRelated?: boolean },
  ): Promise<ClickupTaskSnapshot> {
    const includeRelated = options?.includeRelated !== false;
    const normalizedId = isClickupCustomTaskId(taskId)
      ? normalizeClickupTaskId(taskId)
      : taskId.trim();
    const custom = isClickupCustomTaskId(normalizedId);

    const withRelated = async (
      snapshot: ClickupTaskSnapshot & { relatedNativeIds: string[] },
    ): Promise<ClickupTaskSnapshot> => {
      const relatedTaskIds = includeRelated
        ? await this.resolveRelatedSearchIds(token, snapshot)
        : [];
      return {
        id: snapshot.id,
        customId: snapshot.customId,
        name: snapshot.name,
        status: snapshot.status,
        url: snapshot.url,
        relatedTaskIds,
      };
    };

    if (!custom) {
      const result = await this.fetchTaskOnce(token, normalizedId, undefined);
      if (result.ok) return withRelated(result.snapshot);
      throw this.clickupFetchError(normalizedId, result.status, result.body, false);
    }

    const configured = teamId?.trim() || '';
    let teamIds: string[] = configured ? [configured] : [];

    if (!teamIds.length) {
      teamIds = await this.listAuthorizedTeamIds(token);
      if (!teamIds.length) {
        throw new BadRequestException(
          'IDs customizados do ClickUp (ex.: PROJ-123) exigem o Workspace (Team) ID em Settings, e o token não retornou nenhum workspace.',
        );
      }
    }

    let lastStatus = 0;
    let lastBody = '';
    const tried = new Set<string>();

    const tryTeam = async (candidate: string) => {
      if (tried.has(candidate)) return null;
      tried.add(candidate);
      const result = await this.fetchTaskOnce(token, normalizedId, candidate);
      if (result.ok) return result.snapshot;
      lastStatus = result.status;
      lastBody = result.body;
      return null;
    };

    for (const candidate of teamIds) {
      const hit = await tryTeam(candidate);
      if (hit) return withRelated(hit);
    }

    // Wrong workspace id often returns 401/OAUTH_027 or 404 — retry with teams the token can access.
    const authorized = await this.listAuthorizedTeamIds(token);
    for (const alt of authorized) {
      const hit = await tryTeam(alt);
      if (hit) {
        if (configured && alt !== configured) {
          this.log.warn(
            `ClickUp custom id ${normalizedId}: configured team ${configured} failed; succeeded with team ${alt}`,
          );
        }
        return withRelated(hit);
      }
    }

    throw this.clickupFetchError(normalizedId, lastStatus || 500, lastBody, true);
  }

  private clickupFetchError(
    taskId: string,
    status: number,
    body: string,
    custom: boolean,
  ): BadRequestException {
    const snippet = body.replace(/\s+/g, ' ').slice(0, 180);
    if (status === 401 || status === 403 || /Team not authorized|OAUTH_027/i.test(body)) {
      return new BadRequestException(
        custom
          ? `ClickUp recusou o workspace para a tarefa ${taskId}. Confira o Workspace (Team) ID e se o token tem acesso a esse workspace em Settings. ${snippet}`
          : `ClickUp recusou o acesso à tarefa ${taskId}. Confira o token em Settings. ${snippet}`,
      );
    }
    if (status === 404) {
      return new BadRequestException(
        `Tarefa ClickUp "${taskId}" não encontrada${custom ? ' neste workspace' : ''}.`,
      );
    }
    return new BadRequestException(
      `Falha ao buscar tarefa ClickUp ${taskId} (HTTP ${status}). ${snippet}`,
    );
  }

  private async createComment(
    token: string,
    taskId: string,
    teamId: string | undefined,
    commentText: string,
  ): Promise<void> {
    // Comments should use the native task id from fetchTask — never send custom_task_ids
    // unless the id is still a custom id (rare fallback).
    const query =
      teamId && isClickupCustomTaskId(taskId) ? this.customIdQuery(teamId) : '';
    const url = `${CLICKUP_API}/task/${encodeURIComponent(taskId)}/comment${query}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.clickupHeaders(token),
      body: JSON.stringify({ comment_text: commentText }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new BadRequestException(
        `Falha ao comentar no ClickUp (HTTP ${res.status}): ${body.slice(0, 200)}`,
      );
    }
  }
}
