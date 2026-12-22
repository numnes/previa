const BASE =
  'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium';

export function scriptStatusBadgeClass(status: string): string {
  if (status === 'success') {
    return `${BASE} border-emerald-400/35 bg-emerald-500/15 text-emerald-100/90`;
  }
  if (status === 'running') {
    return `${BASE} border-sky-400/35 bg-sky-500/15 text-sky-100/90`;
  }
  if (status === 'error') {
    return `${BASE} border-rose-400/40 bg-rose-500/15 text-rose-100/90`;
  }
  return `${BASE} border-white/15 bg-white/10 text-white/75`;
}
