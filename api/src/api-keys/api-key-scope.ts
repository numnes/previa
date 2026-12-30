import type { UserRole } from '../auth/user-role';

/** deploy: CI (POST /deploy) only. operator/admin: agents, same rights as that role. */
export const API_KEY_SCOPES = ['deploy', 'operator', 'admin'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const API_KEY_PREFIX: Record<ApiKeyScope, string> = {
  deploy: 'dep_',
  operator: 'prv_op_',
  admin: 'prv_adm_',
};

/** Default validity in days. CI keys do not expire. */
export const API_KEY_DEFAULT_DAYS: Record<ApiKeyScope, number | null> = {
  deploy: null,
  operator: 90,
  admin: 30,
};

export type AuthedApiKey = {
  id: string;
  label: string;
  scope: ApiKeyScope;
  expiresAt: Date | null;
};

export type ApiKeyRequest = {
  method: string;
  originalUrl?: string;
  headers: Record<string, string | string[] | undefined>;
  apiKey?: AuthedApiKey;
  user?: { userId: string; email: string; role: UserRole };
};

/** Role of an agent key; never above the current role of the user who created it. */
export function roleForApiKey(
  scope: ApiKeyScope,
  ownerRole: UserRole,
): UserRole | null {
  if (scope === 'deploy') return null;
  return scope === 'admin' && ownerRole === 'admin' ? 'admin' : 'operator';
}
