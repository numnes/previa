import type { AuthUser, UserRole } from '@/lib/client-auth';
import type { DashboardSummary, HostStats } from '@/app/::handlers/dashboard';
import type {
  AggregatedHostMetrics,
  AggregatedNetworkRequests,
} from '@/app/metrics/::handlers/metrics';
import type { InstanceRow } from '@/app/instances/::handlers/instances';
import type { Project } from '@/app/projects/::handlers/projects';
import type { UserRow } from '@/app/users/::handlers/users';
import type { ApiKeyRow } from '@/app/settings/::handlers/api-keys';
import type {
  ClusterKeyRow,
  ClusterNodeRow,
} from '@/app/settings/::handlers/cluster';
import type { NodeRef } from '@/lib/node-ref';
import type { AmplifyBranchRow } from '@/app/amplify/::handlers/amplify';
import type { ResourceRow } from '@/app/resources/::handlers/resources';
import type { ScriptDetail } from '@/app/scripts/::handlers/scripts';

export const DEMO_CREDENTIALS = {
  admin: { email: 'admin@demo.local', password: 'demo' },
  operator: { email: 'operator@demo.local', password: 'demo' },
} as const;

export const LOCAL_NODE: NodeRef = {
  nodeId: 'local',
  nodeLabel: 'hub-demo',
  nodeBaseUrl: 'https://hub.demo.local',
  isLocal: true,
  online: true,
  canWrite: true,
};

export const REMOTE_NODE_A: NodeRef = {
  nodeId: 'node-edge-1',
  nodeLabel: 'edge-west',
  nodeBaseUrl: 'https://edge-west.demo.local',
  isLocal: false,
  online: true,
  canWrite: true,
};

export const REMOTE_NODE_B: NodeRef = {
  nodeId: 'node-edge-2',
  nodeLabel: 'edge-east',
  nodeBaseUrl: 'https://edge-east.demo.local',
  isLocal: false,
  online: true,
  canWrite: false,
};

function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 3600_000).toISOString();
}

function daysFromNow(d: number): string {
  return new Date(Date.now() + d * 86400_000).toISOString();
}

function hostStats(scale = 1): HostStats {
  return {
    cpu: {
      cores: 8,
      loadavg1: 1.2 * scale,
      loadavg5: 1.4 * scale,
      loadavg15: 1.1 * scale,
    },
    memory: {
      totalBytes: 32 * 1024 ** 3,
      freeBytes: Math.round(12 * 1024 ** 3 * (2 - scale)),
      usedBytes: Math.round(20 * 1024 ** 3 * scale),
      usedPct: Math.min(92, Math.round(55 * scale)),
    },
    disk: {
      path: '/',
      totalBytes: 500 * 1024 ** 3,
      freeBytes: Math.round(220 * 1024 ** 3 * (2 - scale)),
      usedBytes: Math.round(280 * 1024 ** 3 * scale),
      usedPct: Math.min(90, Math.round(48 * scale)),
    },
  };
}

export type DemoProject = Project;
export type DemoInstance = InstanceRow;

export function createDemoUsers(): UserRow[] {
  return [
    {
      id: 'user-admin',
      email: DEMO_CREDENTIALS.admin.email,
      role: 'admin',
      createdAt: hoursAgo(24 * 40),
    },
    {
      id: 'user-operator',
      email: DEMO_CREDENTIALS.operator.email,
      role: 'operator',
      createdAt: hoursAgo(24 * 10),
    },
    {
      id: 'user-operator-2',
      email: 'viewer-ops@demo.local',
      role: 'operator',
      createdAt: hoursAgo(24 * 3),
    },
  ];
}

export function authUserFromRow(row: UserRow): AuthUser {
  return { id: row.id, email: row.email, role: row.role };
}

export function findDemoUser(
  email: string,
  password: string,
  users: UserRow[],
): AuthUser | null {
  const cred =
    email === DEMO_CREDENTIALS.admin.email &&
    password === DEMO_CREDENTIALS.admin.password
      ? DEMO_CREDENTIALS.admin
      : email === DEMO_CREDENTIALS.operator.email &&
          password === DEMO_CREDENTIALS.operator.password
        ? DEMO_CREDENTIALS.operator
        : null;
  if (!cred) return null;
  const row = users.find((u) => u.email === cred.email);
  return row ? authUserFromRow(row) : null;
}

export function createDemoProjects(): DemoProject[] {
  return [
    {
      id: 'proj-storefront',
      slug: 'storefront',
      gitUrl: 'https://github.com/demo/storefront.git',
      serverUrl: 'https://preview.demo.local',
      maxActiveLifetimeDays: 2,
      maxActiveLifetimeHours: 0,
      maxExistenceLifetimeDays: 14,
      maxExistenceLifetimeHours: 0,
      envVars: {
        NODE_ENV: 'production',
        API_URL: 'https://api.demo.local',
      },
      createdAt: hoursAgo(24 * 60),
      ...LOCAL_NODE,
    },
    {
      id: 'proj-docs',
      slug: 'docs-portal',
      gitUrl: 'https://github.com/demo/docs-portal.git',
      serverUrl: 'https://docs-preview.demo.local',
      maxActiveLifetimeDays: null,
      maxActiveLifetimeHours: 12,
      maxExistenceLifetimeDays: 7,
      maxExistenceLifetimeHours: 0,
      envVars: { SITE_THEME: 'dark' },
      createdAt: hoursAgo(24 * 20),
      ...LOCAL_NODE,
    },
    {
      id: 'proj-billing',
      slug: 'billing-api',
      gitUrl: 'https://github.com/demo/billing-api.git',
      serverUrl: 'https://billing.preview.demo.local',
      maxActiveLifetimeDays: 1,
      maxActiveLifetimeHours: 0,
      maxExistenceLifetimeDays: 5,
      maxExistenceLifetimeHours: 0,
      envVars: { STRIPE_MODE: 'test' },
      createdAt: hoursAgo(24 * 15),
      ...REMOTE_NODE_A,
    },
    {
      id: 'proj-analytics',
      slug: 'analytics',
      gitUrl: 'https://github.com/demo/analytics.git',
      serverUrl: 'https://analytics.preview.demo.local',
      maxActiveLifetimeDays: null,
      maxActiveLifetimeHours: null,
      maxExistenceLifetimeDays: null,
      maxExistenceLifetimeHours: null,
      envVars: {},
      createdAt: hoursAgo(24 * 8),
      ...REMOTE_NODE_B,
    },
  ];
}

function instanceBase(
  partial: Omit<
    DemoInstance,
    | 'runtimeOnline'
    | 'runtimeStatus'
    | 'pm2Online'
    | 'active'
    | 'pm2Status'
    | 'runtimeName'
    | 'previewUrl'
  > &
    Partial<
      Pick<
        DemoInstance,
        | 'runtimeOnline'
        | 'runtimeStatus'
        | 'pm2Online'
        | 'active'
        | 'pm2Status'
        | 'runtimeName'
        | 'previewUrl'
      >
    >,
): DemoInstance {
  const online = partial.runtimeOnline ?? partial.status === 'active';
  const statusLabel =
    partial.runtimeStatus ??
    (online ? 'online' : partial.status === 'paused' ? 'stopped' : null);
  const previewUrl =
    partial.previewUrl ??
    (partial.projectServerUrl && partial.projectSlug && partial.branchSlug
      ? `${partial.projectServerUrl.replace(/\/+$/, '')}/${partial.projectSlug}/${partial.branchSlug}/`
      : null);
  return {
    ...partial,
    runtimeName: partial.runtimeName ?? partial.pm2Name,
    runtimeOnline: online,
    runtimeStatus: statusLabel,
    pm2Online: online,
    active: online,
    pm2Status: statusLabel,
    previewUrl,
  };
}

export function createDemoInstances(projects: DemoProject[]): DemoInstance[] {
  const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
  const storefront = byId['proj-storefront'];
  const docs = byId['proj-docs'];
  const billing = byId['proj-billing'];
  const analytics = byId['proj-analytics'];

  return [
    instanceBase({
      id: 'inst-store-feature',
      projectId: storefront.id,
      projectSlug: storefront.slug,
      projectServerUrl: storefront.serverUrl,
      branch: 'feature/checkout-v2',
      branchSlug: 'feature-checkout-v2',
      pm2Name: 'storefront-feature-checkout-v2',
      runner: 'pm2',
      port: 4101,
      status: 'active',
      monit: { cpu: 4.2, memory: 180 * 1024 * 1024 },
      lastDeployError: null,
      activeExpiresAt: daysFromNow(1.5),
      existenceExpiresAt: daysFromNow(12),
      hasActiveLifetimeLimit: true,
      hasExistenceLifetimeLimit: true,
      envVars: { FEATURE_CHECKOUT: '1' },
      projectEnvVars: storefront.envVars,
      createdAt: hoursAgo(30),
      updatedAt: hoursAgo(1),
      ...LOCAL_NODE,
    }),
    instanceBase({
      id: 'inst-store-main',
      projectId: storefront.id,
      projectSlug: storefront.slug,
      projectServerUrl: storefront.serverUrl,
      branch: 'main',
      branchSlug: 'main',
      pm2Name: 'storefront-main',
      runner: 'docker',
      port: 4102,
      status: 'paused',
      idleSleep: true,
      monit: null,
      lastDeployError: null,
      activeExpiresAt: null,
      existenceExpiresAt: daysFromNow(10),
      hasActiveLifetimeLimit: true,
      hasExistenceLifetimeLimit: true,
      envVars: {},
      projectEnvVars: storefront.envVars,
      createdAt: hoursAgo(80),
      updatedAt: hoursAgo(5),
      ...LOCAL_NODE,
    }),
    instanceBase({
      id: 'inst-docs-pr',
      projectId: docs.id,
      projectSlug: docs.slug,
      projectServerUrl: docs.serverUrl,
      branch: 'docs/api-v3',
      branchSlug: 'docs-api-v3',
      pm2Name: 'docs-portal-docs-api-v3',
      runner: 'pm2',
      port: 4103,
      status: 'deploying',
      monit: null,
      lastDeployError: null,
      activeExpiresAt: null,
      existenceExpiresAt: daysFromNow(5),
      hasActiveLifetimeLimit: true,
      hasExistenceLifetimeLimit: true,
      envVars: {},
      projectEnvVars: docs.envVars,
      createdAt: hoursAgo(2),
      updatedAt: hoursAgo(0.1),
      ...LOCAL_NODE,
    }),
    instanceBase({
      id: 'r:node-edge-1:inst-billing-fix',
      projectId: billing.id,
      projectSlug: billing.slug,
      projectServerUrl: billing.serverUrl,
      branch: 'fix/invoice-timezone',
      branchSlug: 'fix-invoice-timezone',
      pm2Name: 'billing-api-fix-invoice-timezone',
      runner: 'docker',
      port: 4201,
      status: 'active',
      monit: { cpu: 2.1, memory: 256 * 1024 * 1024 },
      lastDeployError: null,
      activeExpiresAt: daysFromNow(0.8),
      existenceExpiresAt: daysFromNow(4),
      hasActiveLifetimeLimit: true,
      hasExistenceLifetimeLimit: true,
      envVars: { REGION: 'us-west' },
      projectEnvVars: billing.envVars,
      createdAt: hoursAgo(18),
      updatedAt: hoursAgo(2),
      ...REMOTE_NODE_A,
    }),
    instanceBase({
      id: 'r:node-edge-2:inst-analytics-wait',
      projectId: analytics.id,
      projectSlug: analytics.slug,
      projectServerUrl: analytics.serverUrl,
      branch: 'feat/funnels',
      branchSlug: 'feat-funnels',
      pm2Name: 'analytics-feat-funnels',
      runner: 'pm2',
      port: null,
      status: 'waiting',
      monit: null,
      lastDeployError: null,
      activeExpiresAt: null,
      existenceExpiresAt: null,
      hasActiveLifetimeLimit: false,
      hasExistenceLifetimeLimit: false,
      envVars: {},
      projectEnvVars: analytics.envVars,
      createdAt: hoursAgo(6),
      updatedAt: hoursAgo(6),
      ...REMOTE_NODE_B,
    }),
    instanceBase({
      id: 'inst-store-error',
      projectId: storefront.id,
      projectSlug: storefront.slug,
      projectServerUrl: storefront.serverUrl,
      branch: 'experiment/broken-build',
      branchSlug: 'experiment-broken-build',
      pm2Name: 'storefront-experiment-broken-build',
      runner: 'pm2',
      port: null,
      status: 'error',
      monit: null,
      lastDeployError:
        'Error: Command failed: npm run build\nModule not found: Can\'t resolve ./CheckoutForm',
      activeExpiresAt: null,
      existenceExpiresAt: daysFromNow(9),
      hasActiveLifetimeLimit: true,
      hasExistenceLifetimeLimit: true,
      envVars: {},
      projectEnvVars: storefront.envVars,
      createdAt: hoursAgo(12),
      updatedAt: hoursAgo(11),
      ...LOCAL_NODE,
    }),
  ];
}

export function createDemoClusterKeys(): ClusterKeyRow[] {
  return [
    {
      id: 'ck-1',
      label: 'edge-west write',
      scope: 'write',
      createdAt: hoursAgo(24 * 12),
    },
    {
      id: 'ck-2',
      label: 'readonly ops',
      scope: 'read',
      createdAt: hoursAgo(24 * 4),
    },
  ];
}

export function createDemoClusterNodes(): ClusterNodeRow[] {
  return [
    {
      id: 'cn-1',
      label: REMOTE_NODE_A.nodeLabel,
      baseUrl: REMOTE_NODE_A.nodeBaseUrl!,
      scope: 'write',
      enabled: true,
      createdAt: hoursAgo(24 * 12),
      updatedAt: hoursAgo(2),
    },
    {
      id: 'cn-2',
      label: REMOTE_NODE_B.nodeLabel,
      baseUrl: REMOTE_NODE_B.nodeBaseUrl!,
      scope: 'read',
      enabled: true,
      createdAt: hoursAgo(24 * 8),
      updatedAt: hoursAgo(24),
    },
  ];
}

export function createDemoApiKeys(): ApiKeyRow[] {
  return [
    {
      id: 'ak-1',
      label: 'github-actions',
      scope: 'deploy',
      hint: 'x7Qa',
      createdBy: 'admin@demo.local',
      createdAt: hoursAgo(24 * 30),
      expiresAt: null,
      lastUsedAt: hoursAgo(3),
    },
    {
      id: 'ak-2',
      label: 'qa-agent',
      scope: 'operator',
      hint: 'm2Zk',
      createdBy: 'admin@demo.local',
      createdAt: hoursAgo(24 * 2),
      expiresAt: hoursAgo(-24 * 88),
      lastUsedAt: hoursAgo(1),
    },
  ];
}

export function buildDashboardSummary(
  instances: DemoInstance[],
  projects: DemoProject[],
): DashboardSummary {
  const instancesByStatus: Record<string, number> = {};
  for (const i of instances) {
    instancesByStatus[i.status] = (instancesByStatus[i.status] ?? 0) + 1;
  }
  return {
    maxActiveInstances: 8,
    instancesByStatus,
    deployQueue: instances
      .filter((i) => i.status === 'waiting')
      .map((i) => ({
        id: i.id,
        projectSlug: i.projectSlug,
        branch: i.branch,
        waitingSince: i.createdAt,
        nodeId: i.nodeId,
        nodeLabel: i.nodeLabel,
      })),
    recentProjects: projects
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5)
      .map((p) => ({
        slug: p.slug,
        lastActivityAt: p.createdAt,
        nodeId: p.nodeId,
        nodeLabel: p.nodeLabel,
      })),
    host: hostStats(1),
    hosts: [
      { ...LOCAL_NODE, host: hostStats(1) },
      { ...REMOTE_NODE_A, host: hostStats(1.15) },
      { ...REMOTE_NODE_B, host: hostStats(0.85) },
    ],
    nodes: [LOCAL_NODE, REMOTE_NODE_A, REMOTE_NODE_B],
    recentStatusChanges: [
      {
        at: hoursAgo(0.5),
        instanceId: 'inst-docs-pr',
        projectSlug: 'docs-portal',
        branch: 'docs/api-v3',
        from: 'waiting',
        to: 'deploying',
        nodeId: LOCAL_NODE.nodeId,
        nodeLabel: LOCAL_NODE.nodeLabel,
      },
      {
        at: hoursAgo(2),
        instanceId: 'r:node-edge-1:inst-billing-fix',
        projectSlug: 'billing-api',
        branch: 'fix/invoice-timezone',
        from: 'deploying',
        to: 'active',
        nodeId: REMOTE_NODE_A.nodeId,
        nodeLabel: REMOTE_NODE_A.nodeLabel,
      },
      {
        at: hoursAgo(5),
        instanceId: 'inst-store-main',
        projectSlug: 'storefront',
        branch: 'main',
        from: 'active',
        to: 'paused',
        nodeId: LOCAL_NODE.nodeId,
        nodeLabel: LOCAL_NODE.nodeLabel,
      },
    ],
  };
}

export function demoRoleAllowed(
  role: UserRole | undefined,
  adminOnly: boolean,
): boolean {
  if (!adminOnly) return true;
  return role === 'admin';
}

/** IDs usados no static export (GitHub Pages). */
export const DEMO_PROJECT_STATIC_PARAMS = [
  { id: 'proj-storefront' },
  { id: 'proj-docs' },
  { id: 'proj-billing' },
  { id: 'proj-analytics' },
];

export const DEMO_INSTANCE_STATIC_PARAMS = [
  { id: 'inst-store-feature' },
  { id: 'inst-store-main' },
  { id: 'inst-docs-pr' },
  { id: 'inst-store-error' },
  { id: 'r:node-edge-1:inst-billing-fix' },
  { id: 'r:node-edge-2:inst-analytics-wait' },
];

export const DEMO_RESOURCE_STATIC_PARAMS = [
  { id: 'res-redis' },
  { id: 'res-postgres' },
];

export const DEMO_SCRIPT_STATIC_PARAMS = [
  { id: 'script-create-order' },
  { id: 'script-health-check' },
];

export const DEMO_AMPLIFY_APP_ID = 'd0exampleappid';
export const DEMO_AMPLIFY_DOMAIN = `${DEMO_AMPLIFY_APP_ID}.amplifyapp.com`;

function demoAmplifyJob(
  branchName: string,
  status: string,
  hours: number,
  jobId: string,
): Pick<
  AmplifyBranchRow,
  'lastJobId' | 'lastJobStatus' | 'lastJobStartedAt' | 'lastJobUrl'
> {
  return {
    lastJobId: jobId,
    lastJobStatus: status,
    lastJobStartedAt: hoursAgo(hours),
    lastJobUrl: `https://us-east-1.console.aws.amazon.com/amplify/apps/${DEMO_AMPLIFY_APP_ID}/branches/${encodeURIComponent(branchName)}/deployments/${jobId}`,
  };
}

export function createDemoAmplifyBranches(): AmplifyBranchRow[] {
  return [
    {
      branchName: 'main',
      displayName: 'main',
      stage: 'PRODUCTION',
      enableAutoBuild: true,
      lastUpdatedAt: hoursAgo(2),
      ...demoAmplifyJob('main', 'SUCCEED', 2, '12'),
      previewUrl: `https://main.${DEMO_AMPLIFY_DOMAIN}`,
      clickupTaskId: null,
      clickupTaskUrl: null,
      clickupTaskStatus: null,
      clickupTaskName: null,
    },
    {
      branchName: 'develop',
      displayName: 'develop',
      stage: 'BETA',
      enableAutoBuild: true,
      lastUpdatedAt: hoursAgo(8),
      ...demoAmplifyJob('develop', 'SUCCEED', 8, '9'),
      previewUrl: `https://develop.${DEMO_AMPLIFY_DOMAIN}`,
      clickupTaskId: null,
      clickupTaskUrl: null,
      clickupTaskStatus: null,
      clickupTaskName: null,
    },
    {
      branchName: 'proj-1024',
      displayName: 'proj-1024',
      stage: 'DEVELOPMENT',
      enableAutoBuild: true,
      lastUpdatedAt: hoursAgo(4),
      ...demoAmplifyJob('proj-1024', 'RUNNING', 0, '4'),
      previewUrl: `https://proj-1024.${DEMO_AMPLIFY_DOMAIN}`,
      clickupTaskId: 'PROJ-1024',
      clickupTaskUrl: 'https://app.clickup.com/t/PROJ-1024',
      clickupTaskStatus: 'in progress',
      clickupTaskName: 'Amplify preview example',
    },
    {
      branchName: 'proj-4491',
      displayName: 'proj-4491',
      stage: 'DEVELOPMENT',
      enableAutoBuild: true,
      lastUpdatedAt: hoursAgo(1),
      ...demoAmplifyJob('proj-4491', 'SUCCEED', 1, '7'),
      previewUrl: `https://proj-4491.${DEMO_AMPLIFY_DOMAIN}`,
      clickupTaskId: 'PROJ-4491',
      clickupTaskUrl: 'https://app.clickup.com/t/PROJ-4491',
      clickupTaskStatus: 'code review',
      clickupTaskName: 'Checkout v2 review',
    },
    {
      branchName: 'feature/checkout-v2',
      displayName: 'feature/checkout-v2',
      stage: 'EXPERIMENTAL',
      enableAutoBuild: false,
      lastUpdatedAt: hoursAgo(20),
      ...demoAmplifyJob('feature/checkout-v2', 'FAILED', 20, '2'),
      previewUrl: `https://feature-checkout-v2.${DEMO_AMPLIFY_DOMAIN}`,
      clickupTaskId: null,
      clickupTaskUrl: null,
      clickupTaskStatus: null,
      clickupTaskName: null,
    },
    {
      branchName: 'pr-88',
      displayName: 'pr-88',
      stage: 'PULL_REQUEST',
      enableAutoBuild: true,
      lastUpdatedAt: hoursAgo(6),
      ...demoAmplifyJob('pr-88', 'SUCCEED', 6, '3'),
      previewUrl: `https://pr-88.${DEMO_AMPLIFY_DOMAIN}`,
      clickupTaskId: 'PROJ-88',
      clickupTaskUrl: 'https://app.clickup.com/t/PROJ-88',
      clickupTaskStatus: 'done',
      clickupTaskName: 'Hotfix copy',
    },
  ];
}

function demoHostSeries(node: NodeRef, scale: number): AggregatedHostMetrics['series'][number] {
  const points = [];
  const now = Date.now();
  // ~7 days, 1 point / 30 min for a readable demo chart
  for (let i = 7 * 48; i >= 0; i--) {
    const t = now - i * 30 * 60_000;
    const wave = 0.5 + 0.5 * Math.sin(i / 9 + scale);
    points.push({
      at: new Date(t).toISOString(),
      cpuLoadPct: Math.min(95, Math.round((25 + 40 * wave) * scale)),
      loadavg1: Number((1.1 * wave * scale).toFixed(2)),
      loadavg5: Number((1.3 * wave * scale).toFixed(2)),
      loadavg15: Number((1.0 * wave * scale).toFixed(2)),
      memUsedPct: Math.min(92, Math.round((45 + 20 * wave) * scale)),
      diskUsedPct: Math.min(90, Math.round(48 * scale + wave * 4)),
      memUsedBytes: Math.round(20 * 1024 ** 3 * scale),
      memTotalBytes: 32 * 1024 ** 3,
      diskUsedBytes: Math.round(280 * 1024 ** 3 * scale),
      diskTotalBytes: 500 * 1024 ** 3,
      cpuCores: 8,
    });
  }
  return { ...node, points };
}

export function buildDemoHostMetrics(): AggregatedHostMetrics {
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 86400_000);
  return {
    retentionDays: 7,
    from: from.toISOString(),
    to: to.toISOString(),
    series: [
      demoHostSeries(LOCAL_NODE, 1),
      demoHostSeries(REMOTE_NODE_A, 1.1),
      demoHostSeries(REMOTE_NODE_B, 0.9),
    ],
  };
}

export function buildDemoNetworkRequests(opts?: {
  page?: number;
  pageSize?: number;
}): AggregatedNetworkRequests {
  const page = Math.max(1, opts?.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, opts?.pageSize ?? 50));
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 86400_000);
  const templates = [
    {
      ip: '203.0.113.44',
      method: 'GET',
      endpoint: '/shop-api/feature-checkout/api/health',
      payload: null as string | null,
      statusCode: 200,
      region: 'US, CA',
      projectSlug: 'shop-api',
      branchSlug: 'feature-checkout',
      nodeId: LOCAL_NODE.nodeId,
      nodeLabel: LOCAL_NODE.nodeLabel,
    },
    {
      ip: '10.0.0.12',
      method: 'POST',
      endpoint: '/docs-portal/pr-12/webhooks/stripe',
      payload: 'id=evt_demo&type=invoice.paid',
      statusCode: 201,
      region: 'Local',
      projectSlug: 'docs-portal',
      branchSlug: 'pr-12',
      nodeId: LOCAL_NODE.nodeId,
      nodeLabel: LOCAL_NODE.nodeLabel,
    },
    {
      ip: '198.51.100.7',
      method: 'GET',
      endpoint: '/shop-api/feature-checkout/socket.io/',
      payload: 'EIO=4&transport=websocket',
      statusCode: 101,
      region: 'BR, SP',
      projectSlug: 'shop-api',
      branchSlug: 'feature-checkout',
      nodeId: REMOTE_NODE_A.nodeId,
      nodeLabel: REMOTE_NODE_A.nodeLabel,
    },
  ];
  const all = Array.from({ length: 180 }, (_, i) => {
    const t = templates[i % templates.length]!;
    return {
      id: `net-${i + 1}`,
      at: new Date(to.getTime() - i * 55 * 60_000).toISOString(),
      ip: t.ip,
      method: t.method,
      endpoint: t.endpoint,
      payload: t.payload,
      statusCode: t.statusCode,
      region: t.region,
      userAgent: 'demo-agent',
      projectSlug: t.projectSlug,
      branchSlug: t.branchSlug,
      nodeId: t.nodeId,
      nodeLabel: t.nodeLabel,
    };
  });
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  return {
    retentionDays: 7,
    from: from.toISOString(),
    to: to.toISOString(),
    page,
    pageSize,
    total,
    totalPages,
    items: all.slice(start, start + pageSize),
  };
}

export function createDemoResources(): ResourceRow[] {
  return [
    {
      id: 'res-redis',
      slug: 'redis-shared',
      label: 'Shared Redis',
      kind: 'image',
      image: 'redis:7-alpine',
      dockerfile: null,
      composeYaml: null,
      containerPorts: [6379],
      publishedPorts: { '6379': 16379 },
      envVars: { REDIS_PASSWORD: 'demo-secret' },
      connectionEnv: {
        REDIS_PASSWORD: 'demo-secret',
        REDIS_SHARED_HOST: '127.0.0.1',
        REDIS_SHARED_PORT: '16379',
      },
      connectionDotenv:
        'REDIS_PASSWORD=demo-secret\nREDIS_SHARED_HOST=127.0.0.1\nREDIS_SHARED_PORT=16379\n',
      status: 'running',
      runtimeOnline: true,
      runtimeStatus: 'Up 2 hours',
      runtimeName: 'prv-res-redis-shared',
      lastError: null,
      publicHost: null,
      publicPath: null,
      publicContainerPort: null,
      publicUrl: null,
      publicLocationFile: null,
      createdAt: hoursAgo(48),
      updatedAt: hoursAgo(2),
      ...LOCAL_NODE,
    },
    {
      id: 'res-postgres',
      slug: 'pg-preview',
      label: 'Preview Postgres',
      kind: 'compose',
      image: null,
      dockerfile: null,
      composeYaml: 'services:\n  db:\n    image: postgres:16\n    ports:\n      - "5432"\n',
      containerPorts: [5432],
      publishedPorts: {},
      envVars: { POSTGRES_PASSWORD: 'demo' },
      connectionEnv: {},
      connectionDotenv: '',
      status: 'paused',
      runtimeOnline: false,
      runtimeStatus: 'Exited',
      runtimeName: 'prvrespgpreview',
      lastError: null,
      publicHost: null,
      publicPath: null,
      publicContainerPort: null,
      publicUrl: null,
      publicLocationFile: null,
      createdAt: hoursAgo(12),
      updatedAt: hoursAgo(3),
      ...LOCAL_NODE,
    },
  ];
}

const DEMO_ORDER_SCRIPT = `/**
 * Creates a demo order through the preview API.
 */
async function main() {
  const base = process.env.API_BASE_URL ?? 'https://api.demo.local';
  console.log('POST', \`\${base}/orders\`);
  console.log('created order ord_demo_1');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
`;

export function createDemoScripts(): ScriptDetail[] {
  return [
    {
      id: 'script-create-order',
      slug: 'create-order-flow',
      label: 'Create order flow',
      source: DEMO_ORDER_SCRIPT,
      envVars: {
        API_BASE_URL: 'https://api.demo.local',
        API_TOKEN: 'demo-token',
      },
      lastRunStatus: 'success',
      lastRunExitCode: 0,
      lastRunStartedAt: hoursAgo(1),
      lastRunFinishedAt: hoursAgo(1),
      lastRunOutput:
        '[demo] Starting create-order-flow…\nPOST https://api.demo.local/orders\ncreated order ord_demo_1\n',
      lastRunError: null,
      createdAt: hoursAgo(24),
      updatedAt: hoursAgo(1),
    },
    {
      id: 'script-health-check',
      slug: 'health-check',
      label: 'API health check',
      source: `async function main() {
  const url = process.env.HEALTH_URL ?? 'https://api.demo.local/health';
  const res = await fetch(url);
  console.log('GET', url, '→', res.status);
  if (!res.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
`,
      envVars: { HEALTH_URL: 'https://api.demo.local/health' },
      lastRunStatus: 'idle',
      lastRunExitCode: null,
      lastRunStartedAt: null,
      lastRunFinishedAt: null,
      lastRunOutput: null,
      lastRunError: null,
      createdAt: hoursAgo(8),
      updatedAt: hoursAgo(8),
    },
  ];
}
