import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { ApiKeyRequest } from '../../api-keys/api-key-scope';

/**
 * Dashboard session (JWT) or an agent key already resolved by ApiKeyMiddleware.
 * Use SessionAuthGuard for routes that agent keys must never reach.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<ApiKeyRequest>();
    if (req.apiKey) {
      if (req.user) return true;
      throw new UnauthorizedException(
        'Chave de deploy só funciona em /deploy; gere uma chave operator ou admin',
      );
    }
    return super.canActivate(context);
  }
}
