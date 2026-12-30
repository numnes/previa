import {
  Injectable,
  Logger,
  NestMiddleware,
  UnauthorizedException,
} from '@nestjs/common';
import { headerValue } from '../http/header-value';
import { roleForApiKey, type ApiKeyRequest } from './api-key-scope';
import { ApiKeysService } from './api-keys.service';

/**
 * Resolves X-Previa-Api-Key once per request. Agent keys (operator/admin) fill
 * `req.user`, so the role guards treat them like a logged-in user of that role.
 */
@Injectable()
export class ApiKeyMiddleware implements NestMiddleware {
  private readonly log = new Logger('ApiKey');

  constructor(private readonly apiKeys: ApiKeysService) {}

  async use(req: ApiKeyRequest, _res: unknown, next: () => void) {
    const plain = headerValue(
      req.headers,
      'x-previa-api-key',
      'x-deployer-api-key',
    );
    if (!plain) return next();

    const found = await this.apiKeys.resolve(plain);
    if (!found) {
      throw new UnauthorizedException('Chave de API inválida, expirada ou revogada');
    }
    const { key: row, owner } = found;
    req.apiKey = {
      id: row.id,
      label: row.label,
      scope: row.scope,
      expiresAt: row.expiresAt,
    };
    const role = owner && roleForApiKey(row.scope, owner.role);
    if (owner && role) req.user = { userId: owner.id, email: owner.email, role };
    if (req.method !== 'GET') {
      const path = (req.originalUrl ?? '').split('?')[0];
      this.log.log(`${row.label} (${row.scope}, ${row.id}) ${req.method} ${path}`);
    }
    next();
  }
}
