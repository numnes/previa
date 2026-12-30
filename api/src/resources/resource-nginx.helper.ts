import { execFile } from 'child_process';
import { mkdir, readFile, unlink, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { promisify } from 'util';
import type { ConfigService } from '@nestjs/config';
import { normalizePublicHost, normalizePublicPath } from './resource-public.util';

const execFileAsync = promisify(execFile);

export function locationsDir(config: ConfigService): string {
  const configured = config.get<string>('PREVIA_LOCATIONS_DIR')?.trim();
  if (configured) return configured;
  const home = homedir();
  const next = join(home, 'previa', 'locations');
  const legacy = join(home, 'deployer', 'locations');
  if (existsSync(next)) return next;
  if (existsSync(legacy)) return legacy;
  return next;
}

/** One folder per hostname, so each nginx `server { }` only loads its own resources. */
export function resourceLocationsDir(config: ConfigService, host: string): string {
  return join(locationsDir(config), 'resources', normalizePublicHost(host));
}

export function resourceLocationPath(
  config: ConfigService,
  host: string,
  slug: string,
): string {
  return join(resourceLocationsDir(config, host), `${slug}.location`);
}

export type ResourceLocation = {
  slug: string;
  host: string;
  path: string;
  hostPort: number;
};

export function renderResourceLocation(opts: ResourceLocation): string {
  const host = normalizePublicHost(opts.host);
  const path = normalizePublicPath(opts.path);
  const upstream = `http://127.0.0.1:${opts.hostPort}`;
  const block = (matcher: string, proxyPass: string) => `location ${matcher} {
    proxy_pass ${proxyPass};
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $http_connection;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 86400s;
    proxy_send_timeout 86400s;
    proxy_buffering off;
}
`;
  // The prefix is stripped: /mqtt → /, /mqtt/x → /x. Two locations avoid
  // forwarding //x and matching siblings such as /mqtt-other.
  const blocks =
    path === '/'
      ? [block('/', upstream)]
      : [block(`= ${path}`, `${upstream}/`), block(`^~ ${path}/`, `${upstream}/`)];
  return `# Previa resource ${opts.slug} → ${host}${path}
# Include locations/resources/${host}/*.location only in the nginx server { }
# whose server_name is ${host}.
${blocks.join('\n')}`;
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return null;
    throw e;
  }
}

async function putFile(file: string, content: string | null): Promise<void> {
  if (content !== null) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, 'utf8');
    return;
  }
  try {
    await unlink(file);
  } catch (e) {
    if ((e as { code?: string }).code !== 'ENOENT') throw e;
  }
}

/**
 * Writes the location (or removes it when `next` is null), drops the file of the
 * previous hostname and reloads nginx. If any step fails, including `commit`,
 * the files go back to what they were and the error is rethrown.
 */
export async function applyResourceLocation(
  config: ConfigService,
  opts: {
    slug: string;
    previousHost: string | null;
    next: Omit<ResourceLocation, 'slug'> | null;
    commit?: () => Promise<unknown>;
  },
  reload: () => Promise<void> = reloadNginx,
): Promise<void> {
  const { slug, previousHost, next } = opts;
  const changes = new Map<string, string | null>();
  if (previousHost) {
    changes.set(resourceLocationPath(config, previousHost, slug), null);
  }
  if (next) {
    changes.set(
      resourceLocationPath(config, next.host, slug),
      renderResourceLocation({ slug, ...next }),
    );
  }
  const backup = new Map<string, string | null>();
  for (const file of changes.keys()) backup.set(file, await readIfExists(file));

  let reloaded = false;
  try {
    for (const [file, content] of changes) await putFile(file, content);
    await reload();
    reloaded = true;
    await opts.commit?.();
  } catch (e) {
    for (const [file, content] of backup) await putFile(file, content);
    // nginx only holds the new config if the reload itself went through.
    if (reloaded) await reload();
    throw e;
  }
}

/** Uses plain `nginx` only when sudo is unavailable, so config errors are not masked. */
async function runNginx(args: string[]): Promise<void> {
  const options = { env: { ...process.env }, timeout: 15_000 };
  try {
    await execFileAsync('sudo', ['-n', 'nginx', ...args], options);
  } catch (e) {
    const err = e as { code?: string | number; stderr?: string };
    const sudoUnavailable =
      err.code === 'ENOENT' || /^sudo:/m.test(err.stderr ?? '');
    if (!sudoUnavailable) throw e;
    await execFileAsync('nginx', args, options);
  }
}

export async function reloadNginx(): Promise<void> {
  await runNginx(['-t']);
  await runNginx(['-s', 'reload']);
}
