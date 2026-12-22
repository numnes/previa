'use client';

import { ClientTable } from '@/components/ClientTable';
import { EnvEditor } from '@/components/EnvEditor';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { ReloadButton } from '@/components/ReloadButton';
import { RequireAuth } from '@/components/RequireAuth';
import { getUserClient, isAdmin } from '@/lib/client-auth';
import { normalizeEnvVars, type EnvVarsMap } from '@/lib/env-vars';
import { scriptStatusBadgeClass } from '@/lib/script-status';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { createScript, listScripts, type ScriptListItem } from './::handlers/scripts';

const DEFAULT_SOURCE = `/**
 * Test script — TypeScript.
 * Custom env vars registered on this script are available as process.env.
 */
async function main() {
  const base = process.env.API_BASE_URL ?? '';
  if (!base) {
    throw new Error('Set API_BASE_URL in the script environment');
  }
  const res = await fetch(base);
  console.log('GET', base, '→', res.status);
  if (!res.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
`;

export default function ScriptsPage() {
  const router = useRouter();
  const [admin, setAdmin] = useState(() => isAdmin(getUserClient()));
  const [rows, setRows] = useState<ScriptListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [slug, setSlug] = useState('');
  const [label, setLabel] = useState('');
  const [source, setSource] = useState(DEFAULT_SOURCE);
  const [envVars, setEnvVars] = useState<EnvVarsMap>({});
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await listScripts());
    } catch {
      setError('Could not load scripts.');
    }
  }, []);

  useEffect(() => {
    void load();
    setAdmin(isAdmin(getUserClient()));
  }, [load]);

  async function onCreate() {
    setFormError(null);
    setCreating(true);
    try {
      const created = await createScript({
        slug: slug.trim(),
        label: label.trim() || undefined,
        source,
        envVars: normalizeEnvVars(envVars),
      });
      router.push(`/scripts/${created.id}`);
    } catch {
      setFormError('Could not create the script. Check the slug and source.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <RequireAuth>
      <PageContainer>
        <PageHeader
          title="Test scripts"
          subtitle="TypeScript helpers for API flows that are awkward to run by hand."
          action={
            <div className="flex items-center gap-2">
              {admin ? (
                <button
                  type="button"
                  className="btn text-sm"
                  onClick={() => setShowForm((v) => !v)}
                >
                  {showForm ? 'Cancel' : 'New script'}
                </button>
              ) : null}
              <ReloadButton onReload={load} title="Reload scripts" />
            </div>
          }
        />
        {error ? <div className="alert-error mb-4">{error}</div> : null}
        {showForm ? (
          <div className="card mb-5 p-5">
            <h2 className="text-base font-semibold text-[#e8eaed]">New script</h2>
            <p className="mt-1 text-sm text-[#8b919a]">
              Scripts run on the Previa host with the env vars you register. Open
              the script to edit code, run it, and watch the terminal output.
            </p>
            {formError ? <div className="alert-error mt-3">{formError}</div> : null}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-[#b8bcc4]">
                Slug
                <input
                  className="mt-1 w-full rounded-md border border-white/10 bg-black/20 px-3 py-2 font-mono text-sm text-[#e8eaed]"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="create-order-flow"
                />
              </label>
              <label className="text-sm text-[#b8bcc4]">
                Label
                <input
                  className="mt-1 w-full rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm text-[#e8eaed]"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Create order flow"
                />
              </label>
            </div>
            <label className="mt-3 block text-sm text-[#b8bcc4]">
              TypeScript
              <textarea
                className="mt-1 min-h-[220px] w-full rounded-md border border-white/10 bg-black/30 p-3 font-mono text-xs text-[#e8eaed]"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                spellCheck={false}
              />
            </label>
            <div className="mt-3">
              <EnvEditor
                value={envVars}
                onChange={setEnvVars}
                hint="Passed to the script as process.env when it runs."
              />
            </div>
            <div className="mt-4">
              <button
                type="button"
                className="btn text-sm"
                disabled={creating || !slug.trim() || !source.trim()}
                onClick={() => void onCreate()}
              >
                {creating ? 'Creating…' : 'Create script'}
              </button>
            </div>
          </div>
        ) : null}

        <div className="card p-5">
          {!rows ? (
            <p className="text-sm text-white/70">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-white/55">
              No test scripts yet. Admins can register a TypeScript helper for
              API flows.
            </p>
          ) : (
            <ClientTable
              head={
                <tr className="border-b border-white/10 text-left text-xs text-white/55">
                  <th className="px-2 py-2 font-medium">Name</th>
                  <th className="px-2 py-2 font-medium">Last run</th>
                  <th className="px-2 py-2 font-medium">Updated</th>
                </tr>
              }
            >
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-b border-white/5 text-[#c8ccd4] hover:bg-white/5"
                  onClick={() => router.push(`/scripts/${row.id}`)}
                >
                  <td className="px-2 py-2">
                    <Link
                      href={`/scripts/${row.id}`}
                      className="font-medium text-[#e8eaed] hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {row.label}
                    </Link>
                    <div className="font-mono text-xs text-white/45">{row.slug}</div>
                  </td>
                  <td className="px-2 py-2">
                    <span className={scriptStatusBadgeClass(row.lastRunStatus)}>
                      {row.lastRunStatus}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-xs">
                    {new Date(row.updatedAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </ClientTable>
          )}
        </div>
      </PageContainer>
    </RequireAuth>
  );
}
