import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiKeyRequest } from '../../api-keys/api-key-scope';

/** Any valid API key (resolved by ApiKeyMiddleware); per-scope limits are in the controller. */
@Injectable()
export class DeployApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<ApiKeyRequest>();
    if (!req.apiKey) {
      throw new UnauthorizedException('Cabeçalho X-Previa-Api-Key obrigatório');
    }
    return true;
  }
}
