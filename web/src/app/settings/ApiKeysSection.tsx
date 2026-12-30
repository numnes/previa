'use client';

import { ClientTable } from '@/components/ClientTable';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  type ApiKeyRow,
  type ApiKeyScope,
} from './::handlers/api-keys';

const SCOPES: Record<
  ApiKeyScope,
  { label: string; help: string; days: string; badge: string }
> = {
  deploy: {
    label: 'Deploy (CI)',
    help: 'GitHub Actions only: create and remove previews. Cannot read anything.',
    days: '',
    badge: 'bg-white/10 text-white/60',
  },
  operator: {
    label: 'Operator (test agents)',
    help: 'Read status and logs, wake or redeploy instances, start or stop resources. No secrets, no removal.',
    days: '90',
    badge: 'bg-sky-400/15 text-sky-200',
  },
  admin: {
    label: 'Admin (dev agents)',
    help: 'Also creates, configures, exposes and removes resources, and reads secrets. Equivalent to control of the host.',
    days: '30',
    badge: 'bg-amber-400/15 text-amber-200',
  },
};

function formatDate(value: string | null, fallback: string) {
  return value ? new Date(value).toLocaleString('en-US') : fallback;
}

export function ApiKeysSection() {
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<ApiKeyScope>('operator');
  const [days, setDays] = useState(SCOPES.operator.days);
  const [revoking, setRevoking] = useState<string | null>(null);

  const canCreate = useMemo(() => !creating, [creating]);

  async function refresh() {
    const data = await listApiKeys();
    setKeys(data);
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await listApiKeys();
        if (!alive) return;
        setKeys(data);
      } catch {
        if (!alive) return;
        setError('Could not load API keys.');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section>
      <h2 className="text-sm font-medium text-[#e8eaed]">API keys</h2>
      <p className="mt-1 text-xs text-[#8b919a]">
        Keys for GitHub Actions and agents (header{' '}
        <span className="font-mono">X-Previa-Api-Key</span>). See{' '}
        <Link className="link-muted" href="/setup/agents">
          how to connect an agent
        </Link>
        .
      </p>

      <div className="mt-4">
        {newKey ? (
          <div className="rounded-2xl border border-sky-200/30 bg-sky-200/10 p-4">
            <div className="font-bold">New key generated</div>
            <div className="mt-1.5 text-sm text-white/70">
              Copy it now and store it in a secret manager. It is not shown again.
            </div>
            <div className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/20 p-3 font-mono text-sm">
              {newKey}
            </div>
          </div>
        ) : null}

        {error ? <div className="alert-error mb-3 mt-3">{error}</div> : null}

        <form
          className="mt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            setNewKey(null);
            if (!canCreate) return;
            setCreating(true);
            try {
              const data = await createApiKey({
                label: label.trim() || undefined,
                scope,
                expiresInDays: days ? Number(days) : undefined,
              });
              setNewKey(data.apiKey);
              setLabel('');
              await refresh();
            } catch {
              setError('Could not generate key.');
            } finally {
              setCreating(false);
            }
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <input
              className="input min-w-[12rem] flex-1"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="label — e.g. qa-agent"
            />
            <select
              className="input w-auto"
              aria-label="Access level"
              value={scope}
              onChange={(e) => {
                const next = e.target.value as ApiKeyScope;
                setScope(next);
                setDays(SCOPES[next].days);
              }}
            >
              {(Object.keys(SCOPES) as ApiKeyScope[]).map((s) => (
                <option key={s} value={s}>
                  {SCOPES[s].label}
                </option>
              ))}
            </select>
            <input
              className="input w-36"
              type="number"
              min={1}
              max={365}
              aria-label="Valid for (days)"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              placeholder="no expiry"
              required={scope !== 'deploy'}
            />
            <span className="text-xs text-white/55">days</span>
            <button
              className="btn btn-primary whitespace-nowrap"
              type="submit"
              disabled={!canCreate}
            >
              {creating ? 'Generating…' : 'Generate key'}
            </button>
          </div>
          <p className="mt-2 text-xs text-white/55">{SCOPES[scope].help}</p>
        </form>

        <div className="mt-4">
          <ClientTable
            head={
              <tr>
                <th className="border-b border-white/10 px-3 py-2 text-left font-semibold text-white/85">
                  Label
                </th>
                <th className="border-b border-white/10 px-3 py-2 text-left font-semibold text-white/85">
                  Level
                </th>
                <th className="border-b border-white/10 px-3 py-2 text-left font-semibold text-white/85">
                  Created
                </th>
                <th className="border-b border-white/10 px-3 py-2 text-left font-semibold text-white/85">
                  Expires
                </th>
                <th className="border-b border-white/10 px-3 py-2 text-left font-semibold text-white/85">
                  Last used
                </th>
                <th className="border-b border-white/10 px-3 py-2" />
              </tr>
            }
          >
            {(keys ?? []).map((k) => (
              <tr key={k.id}>
                <td className="border-b border-white/10 px-3 py-2 font-semibold">
                  {k.label}
                  {k.hint ? (
                    <span className="ml-2 font-mono text-xs font-normal text-white/45">
                      …{k.hint}
                    </span>
                  ) : null}
                </td>
                <td className="border-b border-white/10 px-3 py-2 text-white/70">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${SCOPES[k.scope].badge}`}
                  >
                    {k.scope}
                  </span>
                </td>
                <td className="border-b border-white/10 px-3 py-2 text-white/70">
                  {formatDate(k.createdAt, '—')}
                  {k.createdBy ? (
                    <span className="block text-xs text-white/45">{k.createdBy}</span>
                  ) : null}
                </td>
                <td className="border-b border-white/10 px-3 py-2 text-white/70">
                  {k.expiresAt && new Date(k.expiresAt) <= new Date()
                    ? 'Expired'
                    : formatDate(k.expiresAt, 'Never')}
                </td>
                <td className="border-b border-white/10 px-3 py-2 text-white/70">
                  {formatDate(k.lastUsedAt, 'Never')}
                </td>
                <td className="border-b border-white/10 px-3 py-2 text-right">
                  <button
                    type="button"
                    className="btn text-xs"
                    disabled={revoking === k.id}
                    onClick={async () => {
                      if (!confirm(`Revoke API key "${k.label}"? Anything using it stops working now.`)) return;
                      setRevoking(k.id);
                      setError(null);
                      try {
                        await revokeApiKey(k.id);
                        await refresh();
                      } catch {
                        setError('Could not revoke key.');
                      } finally {
                        setRevoking(null);
                      }
                    }}
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
            {keys && keys.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-3 text-white/70">
                  No keys registered.
                </td>
              </tr>
            ) : null}
            {!keys && !error ? (
              <tr>
                <td colSpan={6} className="px-3 py-3 text-white/70">
                  Loading…
                </td>
              </tr>
            ) : null}
          </ClientTable>
        </div>
        <p className="mt-3 text-xs text-white/55">
          The plain-text key is only returned at creation time. Use one key per agent or team, so it can be revoked alone.
        </p>
      </div>
    </section>
  );
}
