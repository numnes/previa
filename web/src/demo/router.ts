import type { AuthUser } from '@/lib/client-auth';
import { DEMO_TOKEN_PREFIX, isDemoToken } from './mode';
import {
  buildDemoHostMetrics,
  buildDemoNetworkRequests,
  findDemoUser,
  LOCAL_NODE,
} from './fixtures';
import type { ResourceRow } from '@/app/resources/::handlers/resources';
import type { ScriptDetail, ScriptListItem } from '@/app/scripts/::handlers/scripts';
import {
  demoDashboard,
  getDemoStore,
  resetDemoStore,
  scheduleDemoDeploy,
  touchInstance,
} from './store';

class DemoHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

class DemoUnauthorizedError extends Error {
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

function requireAuth(headers: HeadersInit | undefined): AuthUser {
  const h = new Headers(headers);
  const auth = h.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!isDemoToken(token)) {
    throw new DemoUnauthorizedError('Demo session required');
  }
  const email = decodeURIComponent(token.slice(DEMO_TOKEN_PREFIX.length));
  const s = getDemoStore();
  const user = s.users.find((u) => u.email === email);
  if (!user) throw new DemoUnauthorizedError('Unknown demo user');
  s.sessionUser = { id: user.id, email: user.email, role: user.role };
  return s.sessionUser;
}

function requireAdmin(user: AuthUser) {
  if (user.role !== 'admin') {
    throw new DemoHttpError(403, 'Permissão insuficiente para esta ação');
  }
}

function parseBody(init?: RequestInit): unknown {
  if (!init?.body) return undefined;
  try {
    return JSON.parse(String(init.body));
  } catch {
    return undefined;
  }
}

function pathParts(pathname: string): string[] {
  return pathname.replace(/\/+$/, '').split('/').filter(Boolean);
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function demoFetchJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const u = new URL(url, 'https://demo.local');
  const parts = pathParts(u.pathname);
  const body = parseBody(init);

  // Login não exige sessão
  if (method === 'POST' && parts[0] === 'auth' && parts[1] === 'login') {
    await delay(200);
    const email = String((body as { email?: string })?.email ?? '');
    const password = String((body as { password?: string })?.password ?? '');
    const s = getDemoStore();
    const user = findDemoUser(email, password, s.users);
    if (!user) throw new DemoHttpError(401, 'Invalid credentials');
    s.sessionUser = user;
    return {
      access_token: `${DEMO_TOKEN_PREFIX}${encodeURIComponent(user.email)}`,
      user,
    } as T;
  }

  const user = requireAuth(init?.headers);

  if (method === 'GET' && parts[0] === 'auth' && parts[1] === 'me') {
    return user as T;
  }

  if (method === 'GET' && parts[0] === 'dashboard' && parts[1] === 'summary') {
    await delay(150);
    return demoDashboard() as T;
  }

  if (method === 'GET' && parts[0] === 'metrics' && parts[1] === 'host') {
    await delay(120);
    return buildDemoHostMetrics() as T;
  }

  if (method === 'GET' && parts[0] === 'metrics' && parts[1] === 'network') {
    await delay(120);
    const page = Number(u.searchParams.get('page') || '1');
    const pageSize = Number(u.searchParams.get('pageSize') || '50');
    return buildDemoNetworkRequests({ page, pageSize }) as T;
  }

  if (parts[0] === 'projects') {
    return handleProjects(method, parts, body, user) as T;
  }
  if (parts[0] === 'instances') {
    return handleInstances(method, parts, body, u.searchParams, user) as Promise<T>;
  }
  if (parts[0] === 'resources') {
    return handleResources(method, parts, body, u.searchParams, user) as Promise<T>;
  }
  if (parts[0] === 'scripts') {
    return handleScripts(method, parts, body, user) as Promise<T>;
  }
  if (parts[0] === 'users') {
    return handleUsers(method, parts, body, user) as T;
  }
  if (parts[0] === 'settings') {
    return handleSettings(method, body, user) as T;
  }
  if (parts[0] === 'amplify') {
    return handleAmplify(method, parts, body, user) as T;
  }
  if (parts[0] === 'cluster-keys') {
    return handleClusterKeys(method, parts, body, user) as T;
  }
  if (parts[0] === 'cluster-nodes') {
    return handleClusterNodes(method, parts, body, user) as T;
  }
  if (parts[0] === 'api-keys') {
    return handleApiKeys(method, parts, body, user) as T;
  }

  throw new DemoHttpError(404, `Demo mock: ${method} ${u.pathname}`);
}

function handleProjects(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  const s = getDemoStore();
  if (method === 'GET' && parts.length === 1) {
    return s.projects;
  }
  if (method === 'GET' && parts.length === 2) {
    const p = s.projects.find((x) => x.id === parts[1]);
    if (!p) throw new DemoHttpError(404, 'Project not found');
    return p;
  }
  if (method === 'POST' && parts.length === 1) {
    requireAdmin(user);
    const b = body as { slug: string; gitUrl: string; serverUrl?: string | null };
    const p = {
      id: `proj-${Date.now()}`,
      slug: b.slug,
      gitUrl: b.gitUrl,
      serverUrl: b.serverUrl ?? null,
      maxActiveLifetimeDays: null,
      maxActiveLifetimeHours: null,
      maxExistenceLifetimeDays: null,
      maxExistenceLifetimeHours: null,
      idlePauseMinutes: null,
      envVars: {},
      createdAt: new Date().toISOString(),
      nodeId: 'local',
      nodeLabel: s.settings.nodeLabel,
      isLocal: true,
      online: true,
      canWrite: true,
      portEnvNames: [],
    };
    s.projects.push(p);
    return p;
  }
  if (method === 'PATCH' && parts.length === 2) {
    requireAdmin(user);
    const idx = s.projects.findIndex((x) => x.id === parts[1]);
    if (idx < 0) throw new DemoHttpError(404, 'Project not found');
    const b = body as Record<string, unknown>;
    s.projects[idx] = { ...s.projects[idx], ...b } as (typeof s.projects)[0];
    for (const inst of s.instances) {
      if (inst.projectId === parts[1] && b.envVars) {
        inst.projectEnvVars = b.envVars as Record<string, string>;
      }
    }
    return s.projects[idx];
  }
  if (method === 'DELETE' && parts.length === 2) {
    requireAdmin(user);
    s.instances = s.instances.filter((i) => i.projectId !== parts[1]);
    s.projects = s.projects.filter((p) => p.id !== parts[1]);
    return { ok: true, instances: { destroyed: 1, failed: 0 } };
  }
  if (
    method === 'POST' &&
    parts.length === 4 &&
    parts[2] === 'instances' &&
    parts[3] === 'teardown'
  ) {
    requireAdmin(user);
    let paused = 0;
    for (const i of s.instances) {
      if (i.projectId === parts[1] && i.status === 'active' && i.isLocal) {
        touchInstance(i.id, { status: 'paused', port: null });
        paused++;
      }
    }
    return { paused, skipped: 0, failed: 0 };
  }
  if (
    method === 'POST' &&
    parts.length === 4 &&
    parts[2] === 'instances' &&
    parts[3] === 'restart'
  ) {
    requireAdmin(user);
    let restarted = 0;
    for (const i of s.instances) {
      if (i.projectId === parts[1] && i.isLocal) {
        touchInstance(i.id, { status: 'deploying', lastDeployError: null });
        scheduleDemoDeploy(i.id);
        restarted++;
      }
    }
    return { restarted, skipped: 0, failed: 0 };
  }
  throw new DemoHttpError(404, 'Unknown projects route');
}

async function handleInstances(
  method: string,
  parts: string[],
  body: unknown,
  search: URLSearchParams,
  user: AuthUser,
) {
  const s = getDemoStore();
  const redactEnv = <T extends { envVars?: Record<string, string>; projectEnvVars?: Record<string, string> }>(
    row: T,
  ): T => {
    if (user.role === 'admin') return row;
    return { ...row, envVars: {}, projectEnvVars: {} };
  };
  if (method === 'GET' && parts.length === 1) {
    await delay(120);
    return s.instances.map(redactEnv);
  }
  if (method === 'GET' && parts.length === 2) {
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    return redactEnv(row);
  }
  if (method === 'GET' && parts.length === 3 && parts[2] === 'logs') {
    const id = parts[1];
    const lines = Number(search.get('lines') ?? 200);
    const output = (s.logs[id] ?? '(no logs)').split('\n').slice(-lines).join('\n');
    const row = s.instances.find((i) => i.id === id);
    return {
      pm2Name: row?.pm2Name ?? id,
      lines,
      output,
    };
  }
  if (method === 'PATCH' && parts.length === 2) {
    requireAdmin(user);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.isLocal) throw new DemoHttpError(404, 'Remote env override not supported');
    const b = body as { envVars?: Record<string, string> };
    return touchInstance(parts[1], { envVars: b.envVars ?? {} });
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'pause') {
    await delay(400);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    if (row.status !== 'active') throw new DemoHttpError(400, 'Only active');
    return touchInstance(parts[1], { status: 'paused', port: null, idleSleep: false });
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'cancel-deploy') {
    await delay(300);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    if (row.status !== 'deploying' && !row.zeroDowntimeInProgress) {
      throw new DemoHttpError(400, 'No deploy in progress');
    }
    if (row.zeroDowntimeInProgress && row.status === 'active') {
      return touchInstance(parts[1], {
        zeroDowntimeInProgress: false,
        lastDeployError:
          'Zero-downtime deploy cancelled. The previous version is still serving.',
      });
    }
    return touchInstance(parts[1], {
      status: 'error',
      zeroDowntimeInProgress: false,
      lastDeployError: 'Deploy cancelled. The build process was stopped.',
    });
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'force-redeploy') {
    await delay(300);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    if (row.status !== 'deploying' && !row.zeroDowntimeInProgress) {
      throw new DemoHttpError(400, 'No deploy in progress');
    }
    // Match API: clear ZD sticky flag; demo “worker” re-sets briefly then finishes.
    const wasZd = row.status === 'active' && row.zeroDowntimeInProgress;
    const next = touchInstance(parts[1], {
      status: row.status === 'active' ? 'active' : 'deploying',
      lastDeployError: null,
      zeroDowntimeInProgress: false,
    });
    if (wasZd && typeof window !== 'undefined') {
      window.setTimeout(() => {
        touchInstance(parts[1], { zeroDowntimeInProgress: true });
      }, 50);
    }
    scheduleDemoDeploy(parts[1]);
    return next;
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'activate') {
    await delay(300);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    const next = touchInstance(parts[1], {
      status: 'deploying',
      lastDeployError: null,
      idleSleep: false,
    });
    scheduleDemoDeploy(parts[1]);
    return next;
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'awake') {
    await delay(400);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    if (row.status !== 'paused' || !row.idleSleep) {
      throw new DemoHttpError(400, 'Only idle-sleep instances can be awoken');
    }
    return touchInstance(parts[1], {
      status: 'active',
      idleSleep: false,
      port: row.port ?? 4100,
      runtimeOnline: true,
      runtimeStatus: 'online',
      pm2Online: true,
      active: true,
      pm2Status: 'online',
    });
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'remove') {
    requireAdmin(user);
    await delay(300);
    const row = s.instances.find((i) => i.id === parts[1]);
    if (!row) throw new DemoHttpError(404, 'Instance not found');
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    s.instances = s.instances.filter((i) => i.id !== parts[1]);
    return { ok: true };
  }
  throw new DemoHttpError(404, 'Unknown instances route');
}

function handleUsers(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  requireAdmin(user);
  const s = getDemoStore();
  if (method === 'GET' && parts.length === 1) return s.users;
  if (method === 'POST' && parts.length === 1) {
    const b = body as { email: string; password: string; role: 'admin' | 'operator' };
    const row = {
      id: `user-${Date.now()}`,
      email: b.email,
      role: b.role,
      createdAt: new Date().toISOString(),
    };
    s.users.push(row);
    return row;
  }
  if (method === 'PATCH' && parts.length === 2) {
    const idx = s.users.findIndex((u) => u.id === parts[1]);
    if (idx < 0) throw new DemoHttpError(404, 'User not found');
    const b = body as { role?: 'admin' | 'operator' };
    if (b.role) s.users[idx] = { ...s.users[idx], role: b.role };
    return s.users[idx];
  }
  if (method === 'DELETE' && parts.length === 2) {
    s.users = s.users.filter((u) => u.id !== parts[1]);
    return { ok: true };
  }
  throw new DemoHttpError(404, 'Unknown users route');
}

function handleSettings(method: string, body: unknown, user: AuthUser) {
  requireAdmin(user);
  const s = getDemoStore();
  const amplifyPayload = () => ({
    amplifyAppId: s.settings.amplifyAppId,
    amplifyRegion: s.settings.amplifyRegion,
    amplifyHiddenBranches: s.settings.amplifyHiddenBranches,
    amplifyHiddenBranchesText: s.settings.amplifyHiddenBranches.join('\n'),
    amplifyMaxBranches: s.settings.amplifyMaxBranches,
    amplifyClickupCommentsEnabled: s.settings.amplifyClickupCommentsEnabled,
    amplifyAccessKeyConfigured: s.settings.amplifyAccessKeyConfigured,
    amplifyAccessKeyLast4: s.settings.amplifyAccessKeyLast4,
    amplifySecretConfigured: s.settings.amplifySecretConfigured,
  });
  if (method === 'GET') {
    return {
      maxActiveInstancesParsed: s.settings.maxActiveInstances,
      max_active_instances: String(s.settings.maxActiveInstances),
      nodeLabel: s.settings.nodeLabel,
      ...amplifyPayload(),
    };
  }
  if (method === 'PATCH') {
    const b = body as {
      maxActiveInstances?: number;
      nodeLabel?: string;
      amplifyAppId?: string;
      amplifyRegion?: string;
      amplifyAccessKeyId?: string;
      amplifySecretAccessKey?: string;
      amplifyHiddenBranches?: string;
      amplifyMaxBranches?: number;
      amplifyClickupCommentsEnabled?: boolean;
    };
    if (b.maxActiveInstances != null) {
      s.settings.maxActiveInstances = b.maxActiveInstances;
    }
    if (b.nodeLabel != null) s.settings.nodeLabel = b.nodeLabel;
    if (b.amplifyAppId !== undefined) s.settings.amplifyAppId = b.amplifyAppId.trim();
    if (b.amplifyRegion !== undefined) {
      s.settings.amplifyRegion = b.amplifyRegion.trim() || 'us-east-1';
    }
    if (b.amplifyAccessKeyId !== undefined) {
      const key = b.amplifyAccessKeyId.trim();
      s.settings.amplifyAccessKeyConfigured = !!key;
      s.settings.amplifyAccessKeyLast4 = key ? key.slice(-4) : '';
    }
    if (b.amplifySecretAccessKey !== undefined) {
      s.settings.amplifySecretConfigured = !!b.amplifySecretAccessKey.trim();
    }
    if (b.amplifyHiddenBranches !== undefined) {
      s.settings.amplifyHiddenBranches = b.amplifyHiddenBranches
        .split(/[\n,]+/)
        .map((n) => n.trim())
        .filter(Boolean);
    }
    if (b.amplifyMaxBranches != null) {
      const n = Math.floor(b.amplifyMaxBranches);
      s.settings.amplifyMaxBranches = Number.isFinite(n) && n >= 1 ? Math.min(n, 1000) : 50;
    }
    if (b.amplifyClickupCommentsEnabled !== undefined) {
      s.settings.amplifyClickupCommentsEnabled = !!b.amplifyClickupCommentsEnabled;
    }
    return {
      maxActiveInstancesParsed: s.settings.maxActiveInstances,
      max_active_instances: String(s.settings.maxActiveInstances),
      nodeLabel: s.settings.nodeLabel,
      ...amplifyPayload(),
    };
  }
  throw new DemoHttpError(404, 'Unknown settings route');
}

function handleAmplify(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  const s = getDemoStore();
  const hidden = new Set(
    s.settings.amplifyHiddenBranches.map((n) => n.trim().toLowerCase()),
  );
  if (method === 'GET' && parts[1] === 'branches' && parts.length === 2) {
    const visible = s.amplifyBranches.filter(
      (b) => !hidden.has(b.branchName.toLowerCase()),
    );
    const slotLimit = s.settings.amplifyMaxBranches || 50;
    const slotUsed = s.amplifyBranches.length;
    return {
      configured: !!s.settings.amplifyAppId,
      appId: s.settings.amplifyAppId || null,
      appName: 'storefront-web',
      defaultDomain: `${s.settings.amplifyAppId || 'demo'}.amplifyapp.com`,
      region: s.settings.amplifyRegion,
      hiddenBranches: s.settings.amplifyHiddenBranches,
      hiddenCount: s.amplifyBranches.length - visible.length,
      slotUsed,
      slotLimit,
      slotAvailable: Math.max(0, slotLimit - slotUsed),
      clickupConfigured: true,
      branches: visible,
    };
  }
  if (
    method === 'POST' &&
    parts[1] === 'branches' &&
    parts[2] === 'delete' &&
    parts.length === 3
  ) {
    requireAdmin(user);
    const name = String((body as { branchName?: string })?.branchName ?? '').trim();
    if (!name) throw new DemoHttpError(400, 'Informe o nome da branch.');
    if (hidden.has(name.toLowerCase())) {
      throw new DemoHttpError(
        400,
        `A branch "${name}" está oculta nas configurações e não pode ser removida por aqui.`,
      );
    }
    const before = s.amplifyBranches.length;
    s.amplifyBranches = s.amplifyBranches.filter(
      (b) => b.branchName.toLowerCase() !== name.toLowerCase(),
    );
    if (s.amplifyBranches.length === before) {
      throw new DemoHttpError(400, `App ou branch Amplify não encontrado. Confira o App ID, a região e o nome da branch.`);
    }
    return { ok: true, branchName: name };
  }
  if (method === 'POST' && parts[1] === 'branches' && parts[2] === 'host' && parts.length === 3) {
    const name = String((body as { branchName?: string })?.branchName ?? '').trim();
    if (!name) throw new DemoHttpError(400, 'Informe o nome da branch.');
    if (hidden.has(name.toLowerCase())) {
      throw new DemoHttpError(
        400,
        `A branch "${name}" está oculta nas configurações e não pode ser hospedada por aqui.`,
      );
    }
    const existing = s.amplifyBranches.find(
      (b) => b.branchName.toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      existing.lastUpdatedAt = new Date().toISOString();
      existing.lastJobId = 'demo-job';
      existing.lastJobStatus = 'RUNNING';
      existing.lastJobStartedAt = existing.lastUpdatedAt;
      existing.lastJobUrl = `https://${s.settings.amplifyRegion}.console.aws.amazon.com/amplify/apps/${s.settings.amplifyAppId || 'demo'}/branches/${encodeURIComponent(existing.branchName)}/deployments/demo-job`;
      return { ok: true, branchName: existing.branchName, action: 'redeployed', jobId: 'demo-job' };
    }
    const slotLimit = s.settings.amplifyMaxBranches || 50;
    if (s.amplifyBranches.length >= slotLimit) {
      throw new DemoHttpError(
        400,
        `Não há slots Amplify disponíveis (${s.amplifyBranches.length}/${slotLimit}). Remova uma branch ou aumente o limite.`,
      );
    }
    const slug = name.replace(/\//g, '-');
    const domain = `${s.settings.amplifyAppId || 'demo'}.amplifyapp.com`;
    const now = new Date().toISOString();
    s.amplifyBranches.push({
      branchName: name,
      displayName: name,
      stage: 'DEVELOPMENT',
      enableAutoBuild: true,
      lastUpdatedAt: now,
      lastJobId: 'demo-job',
      lastJobStatus: 'RUNNING',
      lastJobStartedAt: now,
      lastJobUrl: `https://${s.settings.amplifyRegion}.console.aws.amazon.com/amplify/apps/${s.settings.amplifyAppId || 'demo'}/branches/${encodeURIComponent(name)}/deployments/demo-job`,
      previewUrl: `https://${slug}.${domain}`,
      clickupTaskId: null,
      clickupTaskUrl: null,
      clickupTaskStatus: null,
      clickupTaskName: null,
    });
    return { ok: true, branchName: name, action: 'created', jobId: 'demo-job' };
  }
  throw new DemoHttpError(404, 'Unknown amplify route');
}

function handleClusterKeys(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  requireAdmin(user);
  const s = getDemoStore();
  if (method === 'GET' && parts.length === 1) return s.clusterKeys;
  if (method === 'POST' && parts.length === 1) {
    const b = body as { label?: string; scope?: 'read' | 'write' };
    const row = {
      id: `ck-${Date.now()}`,
      label: b.label || 'new key',
      scope: b.scope ?? 'read',
      createdAt: new Date().toISOString(),
    };
    s.clusterKeys.push(row);
    return { plainKey: `clu_demo_${Math.random().toString(36).slice(2)}`, scope: row.scope };
  }
  if (method === 'DELETE' && parts.length === 2) {
    s.clusterKeys = s.clusterKeys.filter((k) => k.id !== parts[1]);
    return { ok: true };
  }
  throw new DemoHttpError(404, 'Unknown cluster-keys route');
}

function handleClusterNodes(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  requireAdmin(user);
  const s = getDemoStore();
  if (method === 'GET' && parts.length === 1) return s.clusterNodes;
  if (method === 'POST' && parts.length === 1) {
    const b = body as { label: string; baseUrl: string; apiKey: string };
    const row = {
      id: `cn-${Date.now()}`,
      label: b.label,
      baseUrl: b.baseUrl,
      scope: 'read' as const,
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    s.clusterNodes.push(row);
    return row;
  }
  if (method === 'DELETE' && parts.length === 2) {
    s.clusterNodes = s.clusterNodes.filter((n) => n.id !== parts[1]);
    return { ok: true };
  }
  if (method === 'POST' && parts.length === 3 && parts[2] === 'test') {
    const node = s.clusterNodes.find((n) => n.id === parts[1]);
    if (!node) throw new DemoHttpError(404, 'Node not found');
    return {
      ok: true,
      nodeLabel: node.label,
      baseUrl: node.baseUrl,
      scope: node.scope,
    };
  }
  throw new DemoHttpError(404, 'Unknown cluster-nodes route');
}

function handleApiKeys(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  requireAdmin(user);
  const s = getDemoStore();
  if (method === 'GET' && parts.length === 1) return s.apiKeys;
  if (method === 'POST' && parts.length === 1) {
    const b = body as {
      label?: string;
      scope?: 'deploy' | 'operator' | 'admin';
      expiresInDays?: number;
    };
    const apiKey = `dk_demo_${Math.random().toString(36).slice(2)}`;
    s.apiKeys.unshift({
      id: `ak-${Date.now()}`,
      label: b.label || 'new key',
      scope: b.scope ?? 'deploy',
      hint: apiKey.slice(-4),
      createdBy: user.email,
      createdAt: new Date().toISOString(),
      expiresAt: b.expiresInDays
        ? new Date(Date.now() + b.expiresInDays * 86_400_000).toISOString()
        : null,
      lastUsedAt: null,
    });
    return { apiKey };
  }
  if (method === 'DELETE' && parts.length === 2) {
    s.apiKeys = s.apiKeys.filter((k) => k.id !== parts[1]);
    return { ok: true };
  }
  throw new DemoHttpError(404, 'Unknown api-keys route');
}

async function handleResources(
  method: string,
  parts: string[],
  body: unknown,
  search: URLSearchParams,
  user: AuthUser,
) {
  const s = getDemoStore();
  const redact = <T extends { envVars?: Record<string, string>; connectionEnv?: Record<string, string>; connectionDotenv?: string }>(
    row: T,
  ): T => {
    if (user.role === 'admin') return row;
    return { ...row, envVars: {}, connectionEnv: {}, connectionDotenv: '' };
  };
  if (method === 'GET' && parts.length === 1) {
    await delay(100);
    return s.resources.map(redact);
  }
  if (method === 'POST' && parts.length === 1) {
    requireAdmin(user);
    const b = body as {
      slug: string;
      label?: string;
      kind: ResourceRow['kind'];
      image?: string;
      dockerfile?: string;
      composeYaml?: string;
      containerPorts?: number[];
      envVars?: Record<string, string>;
      start?: boolean;
    };
    const slug = b.slug.trim();
    if (s.resources.some((r) => r.slug === slug)) {
      throw new DemoHttpError(409, 'Slug already exists');
    }
    const running = !!b.start;
    const row: ResourceRow = {
      id: `res-${Date.now()}`,
      slug,
      label: b.label?.trim() || slug,
      kind: b.kind,
      image: b.image ?? null,
      dockerfile: b.dockerfile ?? null,
      composeYaml: b.composeYaml ?? null,
      containerPorts: b.containerPorts ?? [6379],
      publishedPorts: running ? { '6379': 17000 } : {},
      envVars: b.envVars ?? {},
      connectionEnv: running
        ? {
            ...(b.envVars ?? {}),
            [`${slug.replace(/-/g, '_').toUpperCase()}_HOST`]: '127.0.0.1',
            [`${slug.replace(/-/g, '_').toUpperCase()}_PORT`]: '17000',
          }
        : {},
      connectionDotenv: running ? 'DEMO_HOST=127.0.0.1\nDEMO_PORT=17000\n' : '',
      status: running ? 'running' : 'paused',
      runtimeOnline: running,
      runtimeStatus: running ? 'Up' : null,
      runtimeName: `prv-res-${slug}`,
      lastError: null,
      publicHost: null,
      publicPath: null,
      publicContainerPort: null,
      publicUrl: null,
      publicLocationFile: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...LOCAL_NODE,
    };
    s.resources.push(row);
    s.logs[row.id] = `[demo] resource ${slug} ready`;
    return redact(row);
  }
  const id = parts[1];
  const row = s.resources.find((r) => r.id === id);
  if (!row) throw new DemoHttpError(404, 'Resource not found');
  if (method === 'GET' && parts.length === 2) return redact(row);
  if (method === 'GET' && parts[2] === 'logs') {
    const lines = Number(search.get('lines') ?? 200);
    return {
      runtimeName: row.runtimeName,
      lines,
      output: (s.logs[id] ?? '(no logs)').split('\n').slice(-lines).join('\n'),
    };
  }
  if (method === 'PATCH' && parts.length === 2) {
    requireAdmin(user);
    const b = body as { envVars?: Record<string, string>; label?: string };
    if (b.label) row.label = b.label;
    if (b.envVars) row.envVars = b.envVars;
    row.updatedAt = new Date().toISOString();
    return redact(row);
  }
  if (method === 'POST' && parts[2] === 'public' && parts[3] === 'remove') {
    requireAdmin(user);
    row.publicHost = null;
    row.publicPath = null;
    row.publicContainerPort = null;
    row.publicUrl = null;
    row.publicLocationFile = null;
    row.updatedAt = new Date().toISOString();
    return redact(row);
  }
  if (method === 'POST' && parts[2] === 'public' && parts.length === 3) {
    requireAdmin(user);
    const published = Object.keys(row.publishedPorts ?? {});
    if (published.length === 0) {
      throw new DemoHttpError(400, 'Start the resource first');
    }
    const b = body as { host?: string; path?: string; containerPort?: number };
    const host = (b.host ?? '').trim().toLowerCase();
    if (!host) throw new DemoHttpError(400, 'Host required');
    const path = (b.path ?? '/').trim() || '/';
    const containerPort = b.containerPort ?? Number(published[0]);
    row.publicHost = host;
    row.publicPath = path.startsWith('/') ? path : `/${path}`;
    row.publicContainerPort = containerPort;
    row.publicUrl = `https://${host}${row.publicPath === '/' ? '/' : row.publicPath}`;
    row.publicLocationFile = `~/previa/locations/resources/${row.publicHost}/${row.slug}.location`;
    row.updatedAt = new Date().toISOString();
    return redact(row);
  }
  if (method === 'POST' && parts[2] === 'start') {
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    await delay(400);
    row.status = 'running';
    row.runtimeOnline = true;
    row.publishedPorts = { [String(row.containerPorts[0] ?? 6379)]: 16379 };
    row.connectionEnv = {
      ...(row.envVars ?? {}),
      [`${row.slug.replace(/-/g, '_').toUpperCase()}_HOST`]: '127.0.0.1',
      [`${row.slug.replace(/-/g, '_').toUpperCase()}_PORT`]: '16379',
    };
    row.connectionDotenv = Object.entries(row.connectionEnv)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    row.updatedAt = new Date().toISOString();
    return redact(row);
  }
  if (method === 'POST' && parts[2] === 'stop') {
    if (!row.canWrite) throw new DemoHttpError(403, 'Read-only node');
    row.status = 'paused';
    row.runtimeOnline = false;
    row.updatedAt = new Date().toISOString();
    return redact(row);
  }
  if (method === 'POST' && parts[2] === 'remove') {
    requireAdmin(user);
    s.resources = s.resources.filter((r) => r.id !== id);
    return { ok: true };
  }
  throw new DemoHttpError(404, 'Unknown resources route');
}

function scriptListItem(row: ScriptDetail): ScriptListItem {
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

function scheduleDemoScriptRun(id: string) {
  if (typeof window === 'undefined') return;
  window.setTimeout(() => {
    const s = getDemoStore();
    const row = s.scripts.find((item) => item.id === id);
    if (!row || row.lastRunStatus !== 'running') return;
    row.lastRunOutput = `${row.lastRunOutput ?? ''}running TypeScript…\n`;
  }, 400);
  window.setTimeout(() => {
    const s = getDemoStore();
    const row = s.scripts.find((item) => item.id === id);
    if (!row || row.lastRunStatus !== 'running') return;
    const base = row.envVars?.API_BASE_URL ?? row.envVars?.HEALTH_URL ?? 'https://api.demo.local';
    row.lastRunOutput = `${row.lastRunOutput ?? ''}GET ${base} → 200\n[demo] finished with exit 0\n`;
    row.lastRunStatus = 'success';
    row.lastRunExitCode = 0;
    row.lastRunError = null;
    row.lastRunFinishedAt = new Date().toISOString();
    row.updatedAt = row.lastRunFinishedAt;
  }, 1600);
}

async function handleScripts(
  method: string,
  parts: string[],
  body: unknown,
  user: AuthUser,
) {
  const s = getDemoStore();
  const redact = (row: ScriptDetail): ScriptDetail => {
    if (user.role === 'admin') return row;
    return { ...row, envVars: {} };
  };
  if (method === 'GET' && parts.length === 1) {
    await delay(80);
    return s.scripts.map(scriptListItem);
  }
  if (method === 'POST' && parts.length === 1) {
    requireAdmin(user);
    const b = body as {
      slug: string;
      label?: string;
      source: string;
      envVars?: Record<string, string>;
    };
    const slug = b.slug.trim();
    if (s.scripts.some((item) => item.slug === slug)) {
      throw new DemoHttpError(409, 'Slug already exists');
    }
    const now = new Date().toISOString();
    const row: ScriptDetail = {
      id: `script-${Date.now()}`,
      slug,
      label: b.label?.trim() || slug,
      source: b.source,
      envVars: b.envVars ?? {},
      lastRunStatus: 'idle',
      lastRunExitCode: null,
      lastRunStartedAt: null,
      lastRunFinishedAt: null,
      lastRunOutput: null,
      lastRunError: null,
      createdAt: now,
      updatedAt: now,
    };
    s.scripts.push(row);
    return redact(row);
  }
  const id = parts[1];
  const row = s.scripts.find((item) => item.id === id);
  if (!row) throw new DemoHttpError(404, 'Script not found');
  if (method === 'GET' && parts[2] === 'logs') {
    return {
      status: row.lastRunStatus,
      output: row.lastRunOutput ?? '',
      exitCode: row.lastRunExitCode,
      error: row.lastRunError,
    };
  }
  if (method === 'GET' && parts.length === 2) return redact({ ...row });
  if (method === 'PATCH' && parts.length === 2) {
    requireAdmin(user);
    if (row.lastRunStatus === 'running') {
      throw new DemoHttpError(400, 'Cannot edit a running script');
    }
    const b = body as {
      label?: string;
      source?: string;
      envVars?: Record<string, string>;
    };
    if (b.label !== undefined) row.label = b.label.trim() || row.slug;
    if (b.source !== undefined) row.source = b.source;
    if (b.envVars !== undefined) row.envVars = b.envVars;
    row.updatedAt = new Date().toISOString();
    return redact({ ...row });
  }
  if (method === 'DELETE' && parts.length === 2) {
    requireAdmin(user);
    if (row.lastRunStatus === 'running') {
      throw new DemoHttpError(400, 'Cannot remove a running script');
    }
    s.scripts = s.scripts.filter((item) => item.id !== id);
    return { ok: true };
  }
  if (method === 'POST' && parts[2] === 'run') {
    if (row.lastRunStatus === 'running') {
      throw new DemoHttpError(409, 'Script already running');
    }
    const now = new Date().toISOString();
    row.lastRunStatus = 'running';
    row.lastRunOutput = `[demo] Starting ${row.slug}…\n`;
    row.lastRunExitCode = null;
    row.lastRunError = null;
    row.lastRunStartedAt = now;
    row.lastRunFinishedAt = null;
    row.updatedAt = now;
    scheduleDemoScriptRun(id);
    return redact({ ...row });
  }
  throw new DemoHttpError(404, 'Unknown scripts route');
}

export function bootstrapDemoSession() {
  resetDemoStore();
}

export { DemoHttpError };
export { DEMO_CREDENTIALS } from './fixtures';
