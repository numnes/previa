import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, Matches, MinLength } from 'class-validator';

export class CreateScriptDto {
  @ApiProperty({ example: 'create-order-flow' })
  @IsString()
  @MinLength(1)
  @Matches(/^[a-z0-9][a-z0-9-]*$/, {
    message: 'slug deve ser minúsculo (letras, números, hífen)',
  })
  slug: string;

  @ApiPropertyOptional({ example: 'Create order flow' })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiProperty({ description: 'TypeScript source of the test script' })
  @IsString()
  @MinLength(1)
  source: string;

  @ApiPropertyOptional({ description: 'Custom env vars KEY → string' })
  @IsOptional()
  @IsObject()
  envVars?: Record<string, string>;
}
