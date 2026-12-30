import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { PREVIEW_STATUSES } from '../../preview-instances/preview-status';

export class ListInstancesDto {
  @ApiPropertyOptional({ example: 'my-app', description: 'Project slug' })
  @IsOptional()
  @IsString()
  project?: string;

  @ApiPropertyOptional({ example: 'proj-1024', description: 'Git branch or branch slug' })
  @IsOptional()
  @IsString()
  branch?: string;

  @ApiPropertyOptional({
    example: 'PROJ-1024',
    description: 'ClickUp task linked to the instance, or a branch with the same name',
  })
  @IsOptional()
  @IsString()
  task?: string;

  @ApiPropertyOptional({ enum: PREVIEW_STATUSES })
  @IsOptional()
  @IsIn(PREVIEW_STATUSES)
  status?: string;
}
