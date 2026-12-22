import { apiBaseClient, httpJson } from '@/lib/http';
import { getTokenClient } from '@/lib/client-auth';
import type { EnvVarsMap } from '@/lib/env-vars';

export type ScriptRunStatus = 'idle' | 'running' | 'success' | 'error';

export type ScriptListItem = {
  id: string;
  slug: string;
  label: string;
  lastRunStatus: ScriptRunStatus;
  lastRunExitCode: number | null;
  lastRunStartedAt: string | null;
  lastRunFinishedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

export type ScriptDetail = ScriptListItem & {
  source: string;
  envVars?: EnvVarsMap;
  lastRunOutput: string | null;
  lastRunError: string | null;
};

export type ScriptLogsResponse = {
  status: ScriptRunStatus;
  output: string;
  exitCode: number | null;
  error: string | null;
};

export type CreateScriptInput = {
  slug: string;
  label?: string;
  source: string;
  envVars?: EnvVarsMap;
};

function authHeaders() {
  return { Authorization: `Bearer ${getTokenClient()}` };
}

export async function listScripts(): Promise<ScriptListItem[]> {
  return httpJson<ScriptListItem[]>(`${apiBaseClient()}/scripts`, {
    headers: authHeaders(),
  });
}

export async function getScript(id: string): Promise<ScriptDetail> {
  return httpJson<ScriptDetail>(`${apiBaseClient()}/scripts/${id}`, {
    headers: authHeaders(),
  });
}

export async function createScript(body: CreateScriptInput): Promise<ScriptDetail> {
  return httpJson<ScriptDetail>(`${apiBaseClient()}/scripts`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function patchScript(
  id: string,
  body: Partial<Pick<CreateScriptInput, 'label' | 'source' | 'envVars'>>,
): Promise<ScriptDetail> {
  return httpJson<ScriptDetail>(`${apiBaseClient()}/scripts/${id}`, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function removeScript(id: string): Promise<{ ok: true }> {
  return httpJson<{ ok: true }>(`${apiBaseClient()}/scripts/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
}

export async function runScript(id: string): Promise<ScriptDetail> {
  return httpJson<ScriptDetail>(`${apiBaseClient()}/scripts/${id}/run`, {
    method: 'POST',
    headers: authHeaders(),
  });
}

export async function getScriptLogs(id: string): Promise<ScriptLogsResponse> {
  return httpJson<ScriptLogsResponse>(`${apiBaseClient()}/scripts/${id}/logs`, {
    headers: authHeaders(),
  });
}
