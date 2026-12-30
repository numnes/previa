import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Equals, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';

export class AssignResourcePublicDto {
  @ApiProperty({ example: 'mqtt.example.com' })
  @IsString()
  @MinLength(1)
  host: string;

  @ApiProperty({
    example: true,
    description:
      'Must be true: confirms the service requires authentication before it is exposed.',
  })
  @Equals(true, {
    message:
      'authConfirmed deve ser true: confirme que o recurso exige autenticação antes de expor',
  })
  authConfirmed: boolean;

  @ApiPropertyOptional({ example: '/', description: 'Nginx path. Use / for a dedicated domain.' })
  @IsOptional()
  @IsString()
  path?: string;

  @ApiPropertyOptional({
    example: 9001,
    description: 'Container port to proxy. Defaults to the first published port.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  containerPort?: number;
}
