import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { ApiKeyRequest } from '../../api-keys/api-key-scope';

/**
 * Logged-in user only. Protects credentials (users, API keys, settings, cluster),
 * so a leaked agent key cannot create access that outlives its revocation.
 */
@Injectable()
export class SessionAuthGuard extends AuthGuard('jwt') {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<ApiKeyRequest>();
    if (req.apiKey) {
      throw new ForbiddenException(
        'Esta operação exige login no painel; chaves de API não têm acesso',
      );
    }
    return super.canActivate(context);
  }
}
