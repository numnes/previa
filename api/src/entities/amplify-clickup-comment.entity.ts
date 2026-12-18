import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Dedup: one ClickUp comment per Amplify branch (first SUCCEED with a preview URL).
 * Cleared when the branch is deleted via Previa so a re-host can notify again.
 */
@Entity('amplify_clickup_comments')
@Unique('UQ_amplify_clickup_branch', ['branchName'])
export class AmplifyClickupComment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'branch_name', type: 'varchar' })
  branchName: string;

  @Column({ name: 'preview_url', type: 'varchar' })
  previewUrl: string;

  @Column({ name: 'task_id', type: 'varchar' })
  taskId: string;

  @Column({ name: 'last_job_id', type: 'varchar', nullable: true })
  lastJobId: string | null;

  @Column({ name: 'commented_at', type: 'timestamptz' })
  commentedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
