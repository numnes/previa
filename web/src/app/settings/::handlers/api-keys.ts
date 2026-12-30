import { apiBaseClient, httpJson } from '@/lib/http';
import { getTokenClient } from '@/lib/client-auth';

export type ApiKeyScope = 'deploy' | 'operator' | 'admin';

export type ApiKeyRow = {
  id: string;
  label: string;
  scope: ApiKeyScope;
  hint: string | null;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
};

function authHeaders() {
  return { Authorization: `Bearer ${getTokenClient()}` };
}

export async function listApiKeys(): Promise<ApiKeyRow[]> {
  return await httpJson<ApiKeyRow[]>(`${apiBaseClient()}/api-keys`, {
    headers: authHeaders(),
  });
}

export async function createApiKey(body: {
  label?: string;
  scope: ApiKeyScope;
  expiresInDays?: number;
}): Promise<{ apiKey: string }> {
  return await httpJson<{ apiKey: string }>(`${apiBaseClient()}/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
  });
}

export async function revokeApiKey(id: string): Promise<{ ok: true }> {
  return await httpJson<{ ok: true }>(`${apiBaseClient()}/api-keys/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
}
