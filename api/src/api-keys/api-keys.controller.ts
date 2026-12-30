import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './dto/create-api-key.dto';

@ApiTags('api-keys')
@ApiBearerAuth('jwt')
@Controller('api-keys')
@UseGuards(SessionAuthGuard, RolesGuard)
@Roles('admin')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @ApiOkResponse({
    description: 'Retorna a chave em texto plano (uma única vez)',
  })
  @Post()
  async create(
    @Req() req: { user: { userId: string } },
    @Body() body: CreateApiKeyDto,
  ) {
    const { plainKey, row } = await this.apiKeys.create(req.user.userId, body);
    return {
      apiKey: plainKey,
      scope: row.scope,
      expiresAt: row.expiresAt,
      message: 'Guarde esta chave; ela não será exibida novamente.',
    };
  }

  @ApiOkResponse({ description: 'Lista as chaves deste nó (sem o valor)' })
  @Get()
  list() {
    return this.apiKeys.list();
  }

  @ApiOkResponse({ description: 'Revoga a chave imediatamente' })
  @Delete(':id')
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return this.apiKeys.revoke(id);
  }
}
