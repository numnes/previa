const HOST_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/i;

const PATH_RE = /^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?\/?$/;

export function normalizePublicHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '');
}

export function isValidPublicHost(value: string): boolean {
  const host = normalizePublicHost(value);
  if (!host || host.includes('/') || host.includes(':') || host.includes(' ')) {
    return false;
  }
  return HOST_RE.test(host);
}

/** `/` or a path such as `/mqtt` or `/resources/mqtt/`. */
export function normalizePublicPath(value: string | undefined): string {
  const raw = (value ?? '/').trim() || '/';
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  if (withSlash === '/') return '/';
  return withSlash.replace(/\/+$/, '') || '/';
}

export function isValidPublicPath(value: string): boolean {
  const path = normalizePublicPath(value);
  if (path.includes('..')) return false;
  return PATH_RE.test(path);
}

export function publicUrlFor(host: string, path: string): string {
  const normalizedPath = normalizePublicPath(path);
  return `https://${normalizePublicHost(host)}${normalizedPath === '/' ? '/' : normalizedPath}`;
}
