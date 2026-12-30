import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { DeployController } from '../deploy/deploy.controller';
import { roleForApiKey, type ApiKeyRequest, type ApiKeyScope } from './api-key-scope';
import { ApiKeyMiddleware } from './api-key.middleware';
import { ApiKeysService } from './api-keys.service';

function row(scope: ApiKeyScope, extra: Record<string, unknown> = {}) {
  return {
    id: 'k1',
    label: 'qa',
    scope,
    userId: 'u1',
    expiresAt: null,
    lastUsedAt: new Date(),
    ...extra,
  };
}

const OWNER = { id: 'u1', email: 'a@b.c', role: 'admin' };

async function authenticate(
  found: unknown,
  owner: unknown = OWNER,
): Promise<ApiKeyRequest> {
  const repo = { findOne: jest.fn().mockResolvedValue(found), update: jest.fn() };
  const users = { findOne: jest.fn().mockResolvedValue(owner) };
  const mw = new ApiKeyMiddleware(new ApiKeysService(repo as never, users as never));
  const req: ApiKeyRequest = { method: 'GET', headers: { 'x-previa-api-key': 'x' } };
  await mw.use(req, {}, () => undefined);
  return req;
}

const ctx = (req: ApiKeyRequest) =>
  ({ switchToHttp: () => ({ getRequest: () => req }) }) as never;

describe('agent API keys', () => {
  it('never exceeds the current role of the owner', () => {
    expect(roleForApiKey('admin', 'admin')).toBe('admin');
    expect(roleForApiKey('admin', 'operator')).toBe('operator');
    expect(roleForApiKey('operator', 'admin')).toBe('operator');
    expect(roleForApiKey('deploy', 'admin')).toBeNull();
  });

  it('gives the request the role of the key', async () => {
    const req = await authenticate(row('operator'));
    expect(req.user?.role).toBe('operator');
    expect(new JwtAuthGuard().canActivate(ctx(req))).toBe(true);
  });

  it('rejects unknown and expired keys', async () => {
    await expect(authenticate(null)).rejects.toThrow(UnauthorizedException);
    await expect(
      authenticate(row('operator', { expiresAt: new Date(Date.now() - 1) })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('drops agent keys of a deleted user, but keeps CI keys', async () => {
    await expect(authenticate(row('admin'), null)).rejects.toThrow(UnauthorizedException);
    expect((await authenticate(row('deploy'), null)).apiKey?.scope).toBe('deploy');
  });

  it('keeps deploy keys out of every other route', async () => {
    const req = await authenticate(row('deploy'));
    expect(() => new JwtAuthGuard().canActivate(ctx(req))).toThrow(UnauthorizedException);
  });

  it('keeps every key, even admin, out of credential routes', async () => {
    const req = await authenticate(row('admin'));
    expect(() => new SessionAuthGuard().canActivate(ctx(req))).toThrow(ForbiddenException);
  });

  it('does not let an operator key destroy or pick the image', async () => {
    const service = { enqueueDeploy: jest.fn(), enqueueDestroy: jest.fn() };
    const controller = new DeployController(service as never);
    const op = await authenticate(row('operator'));
    const body = { project: 'p', branch: 'b' };
    await expect(controller.destroy(body as never, op)).rejects.toThrow(ForbiddenException);
    await expect(
      controller.createDeploy({ ...body, image: 'x' } as never, op),
    ).rejects.toThrow(ForbiddenException);
    await controller.createDeploy(body as never, op);
    await controller.destroy(body as never, await authenticate(row('deploy')));
    expect(service.enqueueDeploy).toHaveBeenCalledTimes(1);
    expect(service.enqueueDestroy).toHaveBeenCalledTimes(1);
  });
});
