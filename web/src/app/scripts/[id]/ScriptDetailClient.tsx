'use client';

import { EnvEditor } from '@/components/EnvEditor';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { ReloadButton } from '@/components/ReloadButton';
import { RequireAuth } from '@/components/RequireAuth';
import { getUserClient, isAdmin } from '@/lib/client-auth';
import { normalizeEnvVars, type EnvVarsMap } from '@/lib/env-vars';
import { scriptStatusBadgeClass } from '@/lib/script-status';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getScript,
  getScriptLogs,
  patchScript,
  removeScript,
  runScript,
  type ScriptDetail,
} from '../::handlers/scripts';

export default function ScriptDetailClient() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const admin = isAdmin(getUserClient());
  const [row, setRow] = useState<ScriptDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [source, setSource] = useState('');
  const [envVars, setEnvVars] = useState<EnvVarsMap>({});
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [logs, setLogs] = useState('');
  const [logsError, setLogsError] = useState<string | null>(null);
  const termRef = useRef<HTMLPreElement>(null);
  const stickToBottom = useRef(true);

  const dirty =
    !!row &&
    admin &&
    (label !== row.label ||
      source !== row.source ||
      JSON.stringify(normalizeEnvVars(envVars)) !==
        JSON.stringify(normalizeEnvVars(row.envVars)));

  const applyDetail = useCallback((data: ScriptDetail) => {
    setRow(data);
    setLabel(data.label);
    setSource(data.source);
    setEnvVars(normalizeEnvVars(data.envVars));
    setLogs(data.lastRunOutput ?? '');
    setRunning(data.lastRunStatus === 'running');
  }, []);

  const load = useCallback(async () => {
    setError(null);
    const data = await getScript(id);
    applyDetail(data);
    return data;
  }, [applyDetail, id]);

  const loadLogs = useCallback(async () => {
    try {
      const res = await getScriptLogs(id);
      setLogs(res.output);
      setLogsError(res.error);
      setRunning(res.status === 'running');
      setRow((prev) =>
        prev
          ? {
              ...prev,
              lastRunStatus: res.status,
              lastRunOutput: res.output,
              lastRunExitCode: res.exitCode,
              lastRunError: res.error,
            }
          : prev,
      );
    } catch {
      setLogsError('Could not load logs.');
    }
  }, [id]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        await load();
      } catch {
        if (alive) setError('Could not load script.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [load]);

  useEffect(() => {
    if (!row || row.lastRunStatus !== 'running') return;
    const timer = window.setInterval(() => {
      void loadLogs();
    }, 700);
    return () => window.clearInterval(timer);
  }, [loadLogs, row]);

  useEffect(() => {
    const el = termRef.current;
    if (!el || !stickToBottom.current) return;
    el.scrollTop = el.scrollHeight;
  }, [logs]);

  async function onSave() {
    if (!admin || saving || !row) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await patchScript(id, {
        label: label.trim() || row.slug,
        source,
        envVars: normalizeEnvVars(envVars),
      });
      applyDetail(updated);
    } catch {
      setError('Could not save the script. It cannot be edited while running.');
    } finally {
      setSaving(false);
    }
  }

  async function onRun() {
    if (running || dirty) return;
    setError(null);
    try {
      const started = await runScript(id);
      applyDetail(started);
      stickToBottom.current = true;
    } catch {
      setError('Could not start the script.');
    }
  }

  async function onRemove() {
    if (!admin || removing || !row) return;
    if (!window.confirm(`Remove script ${row.slug}?`)) return;
    setRemoving(true);
    setError(null);
    try {
      await removeScript(id);
      router.push('/scripts');
    } catch {
      setError('Could not remove the script. It cannot be removed while running.');
      setRemoving(false);
    }
  }

  const busy = running || row?.lastRunStatus === 'running';

  return (
    <RequireAuth>
      <PageContainer>
        <div className="mb-3 text-sm text-[#b8bcc4]">
          <Link className="link-muted" href="/scripts">
            ← Back to scripts
          </Link>
        </div>
        {error ? <div className="alert-error mb-4">{error}</div> : null}
        {loading || !row ? (
          <p className="text-sm text-white/55">Loading…</p>
        ) : (
          <>
            <PageHeader
              title={row.label}
              subtitle={row.slug}
              action={
                <ReloadButton
                  onReload={() => {
                    void load().catch(() => setError('Could not load script.'));
                  }}
                  title="Reload script"
                />
              }
            />
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className={scriptStatusBadgeClass(row.lastRunStatus)}>
                {row.lastRunStatus}
              </span>
              {row.lastRunExitCode != null ? (
                <span className="text-xs text-white/55">
                  exit {row.lastRunExitCode}
                </span>
              ) : null}
              <button
                type="button"
                className="btn text-sm"
                disabled={busy || dirty}
                title={dirty ? 'Save changes before running' : 'Run script'}
                onClick={() => void onRun()}
              >
                {busy ? 'Running…' : 'Run'}
              </button>
              {admin ? (
                <button
                  type="button"
                  className="btn text-sm"
                  disabled={saving || busy || !dirty}
                  onClick={() => void onSave()}
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              ) : null}
              {admin ? (
                <button
                  type="button"
                  className="btn text-sm text-rose-200"
                  disabled={removing || busy}
                  onClick={() => void onRemove()}
                >
                  {removing ? 'Removing…' : 'Remove'}
                </button>
              ) : null}
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <div className="card p-5 lg:col-span-2">
                {admin ? (
                  <label className="mb-3 block text-sm text-[#b8bcc4]">
                    Label
                    <input
                      className="mt-1 w-full max-w-md rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm text-[#e8eaed]"
                      value={label}
                      disabled={busy}
                      onChange={(e) => setLabel(e.target.value)}
                    />
                  </label>
                ) : null}
                <h2 className="text-base font-semibold text-[#e8eaed]">TypeScript</h2>
                <p className="mt-1 text-sm text-[#8b919a]">
                  Runs with <code className="font-mono text-xs">tsx</code> on the
                  Previa host. Registered env vars are available as{' '}
                  <code className="font-mono text-xs">process.env</code>.
                </p>
                <textarea
                  className="mt-3 min-h-[320px] w-full rounded-md border border-white/10 bg-black/30 p-3 font-mono text-xs text-[#e8eaed]"
                  value={source}
                  readOnly={!admin || busy}
                  onChange={(e) => setSource(e.target.value)}
                  spellCheck={false}
                />
              </div>

              {admin ? (
                <div className="card p-5 lg:col-span-2">
                  <h2 className="text-base font-semibold text-[#e8eaed]">
                    Environment
                  </h2>
                  <p className="mt-1 text-sm text-[#8b919a]">
                    Same editor as instances. These values are injected when the
                    script runs and stay hidden from operators.
                  </p>
                  <div className="mt-3">
                    <EnvEditor
                      value={envVars}
                      onChange={setEnvVars}
                      disabled={busy}
                    />
                  </div>
                </div>
              ) : null}

              <div className="card p-5 lg:col-span-2">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-[#e8eaed]">Terminal</h2>
                  {logsError ? (
                    <span className="text-xs text-rose-200">{logsError}</span>
                  ) : null}
                </div>
                <pre
                  ref={termRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    stickToBottom.current =
                      el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                  }}
                  className="max-h-[420px] min-h-[180px] overflow-auto rounded border border-white/10 bg-[#0b0d10] p-3 font-mono text-xs leading-relaxed text-[#d1d5db]"
                >
                  {logs.trim() ? logs : 'No output yet. Run the script to see logs here.'}
                  {busy ? (
                    <span className="ml-1 inline-block animate-pulse text-sky-200">
                      ▍
                    </span>
                  ) : null}
                </pre>
              </div>
            </div>
          </>
        )}
      </PageContainer>
    </RequireAuth>
  );
}
