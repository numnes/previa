import { createHash, randomBytes } from 'crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ApiKey } from '../entities/api-key.entity';
import { User } from '../entities/user.entity';
import {
  API_KEY_DEFAULT_DAYS,
  API_KEY_PREFIX,
  type ApiKeyScope,
} from './api-key-scope';

const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_USED_RESOLUTION_MS = 60_000;

@Injectable()
export class ApiKeysService {
  constructor(
    @InjectRepository(ApiKey)
    private readonly repo: Repository<ApiKey>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  static hashKey(plain: string): string {
    return createHash('sha256').update(plain, 'utf8').digest('hex');
  }

  /**
   * Returns the key and its owner, or null when unknown or expired.
   * The owner is looked up by `user_id`: the FK column of the `user` relation
   * (`userId`) was never filled, so that relation always loads empty.
   */
  async resolve(
    plain: string,
  ): Promise<{ key: ApiKey; owner: User | null } | null> {
    const row = await this.repo.findOne({
      where: { keyHash: ApiKeysService.hashKey(plain) },
    });
    if (!row) return null;
    const now = Date.now();
    if (row.expiresAt && row.expiresAt.getTime() <= now) return null;
    const owner = await this.users.findOne({ where: { id: row.userId } });
    // CI keys keep working after their creator leaves; agent keys do not.
    if (!owner && row.scope !== 'deploy') return null;
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
      await this.repo.update(row.id, { lastUsedAt: new Date(now) });
    }
    return { key: row, owner };
  }

  async create(
    userId: string,
    input: { label?: string; scope?: ApiKeyScope; expiresInDays?: number } = {},
  ) {
    const scope = input.scope ?? 'deploy';
    const plainKey = API_KEY_PREFIX[scope] + randomBytes(32).toString('base64url');
    const days = input.expiresInDays ?? API_KEY_DEFAULT_DAYS[scope];
    const row = await this.repo.save(
      this.repo.create({
        userId,
        keyHash: ApiKeysService.hashKey(plainKey),
        label:
          input.label?.trim() ||
          (scope === 'deploy' ? 'github-actions' : `agent-${scope}`),
        scope,
        hint: plainKey.slice(-4),
        expiresAt: days ? new Date(Date.now() + days * DAY_MS) : null,
        lastUsedAt: null,
      }),
    );
    return { plainKey, row };
  }

  /** Every key on this node, so any admin can audit and revoke them. */
  async list() {
    const rows = await this.repo.find({ order: { createdAt: 'DESC' } });
    const owners = await this.users.find({
      where: { id: In([...new Set(rows.map((k) => k.userId))]) },
    });
    const emails = new Map(owners.map((u) => [u.id, u.email]));
    return rows.map((k) => ({
      id: k.id,
      label: k.label,
      scope: k.scope,
      hint: k.hint,
      createdBy: emails.get(k.userId) ?? null,
      createdAt: k.createdAt,
      expiresAt: k.expiresAt,
      lastUsedAt: k.lastUsedAt,
    }));
  }

  async revoke(id: string): Promise<{ ok: true }> {
    const res = await this.repo.delete(id);
    if (!res.affected) throw new NotFoundException('Chave não encontrada');
    return { ok: true };
  }
}
