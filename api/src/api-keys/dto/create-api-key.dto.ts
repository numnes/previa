import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { API_KEY_SCOPES, type ApiKeyScope } from '../api-key-scope';

export class CreateApiKeyDto {
  @ApiPropertyOptional({ example: 'qa-agent' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;

  @ApiPropertyOptional({
    enum: API_KEY_SCOPES,
    default: 'deploy',
    description: 'deploy: CI only. operator/admin: agents, with the rights of that role.',
  })
  @IsOptional()
  @IsIn(API_KEY_SCOPES)
  scope?: ApiKeyScope;

  @ApiPropertyOptional({
    example: 90,
    description: 'Validity in days. Default: 90 (operator), 30 (admin), none (deploy).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiresInDays?: number;
}
