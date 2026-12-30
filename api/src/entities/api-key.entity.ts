import {
  Column,
  CreateDateColumn,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { ApiKeyScope } from '../api-keys/api-key-scope';
import { User } from './user.entity';

@Entity('api_keys')
export class ApiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'key_hash', unique: true })
  keyHash: string;

  @Column({ default: 'default' })
  label: string;

  /** Keys created before scopes existed stay limited to deploys. */
  @Column({ type: 'varchar', length: 16, default: 'deploy' })
  scope: ApiKeyScope;

  /** Last characters of the key, to tell keys apart in the list. */
  @Column({ type: 'varchar', length: 8, nullable: true })
  hint: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  @ManyToOne(() => User, (u) => u.apiKeys, { onDelete: 'CASCADE' })
  user: User;

  @Column({ name: 'user_id' })
  userId: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
