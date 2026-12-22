import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

/** idle | running | success | error */
export type TestScriptRunStatus = 'idle' | 'running' | 'success' | 'error';

@Entity('test_scripts')
@Unique('UQ_test_script_slug', ['slug'])
export class TestScript {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 80 })
  slug: string;

  @Column({ type: 'varchar', length: 160 })
  label: string;

  /** TypeScript source executed with tsx on the API host. */
  @Column({ type: 'text' })
  source: string;

  @Column({ name: 'env_vars', type: 'jsonb', default: {} })
  envVars: Record<string, string>;

  @Column({ name: 'last_run_status', type: 'varchar', length: 16, default: 'idle' })
  lastRunStatus: TestScriptRunStatus;

  @Column({ name: 'last_run_output', type: 'text', nullable: true })
  lastRunOutput: string | null;

  @Column({ name: 'last_run_exit_code', type: 'int', nullable: true })
  lastRunExitCode: number | null;

  @Column({ name: 'last_run_error', type: 'text', nullable: true })
  lastRunError: string | null;

  @Column({ name: 'last_run_started_at', type: 'timestamptz', nullable: true })
  lastRunStartedAt: Date | null;

  @Column({ name: 'last_run_finished_at', type: 'timestamptz', nullable: true })
  lastRunFinishedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
