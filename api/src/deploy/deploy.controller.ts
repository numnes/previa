import { Body, Controller, ForbiddenException, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { ApiKeyRequest } from '../api-keys/api-key-scope';
import { DeployApiKeyGuard } from './guards/deploy-api-key.guard';
import { DeployBodyDto } from './dto/deploy-body.dto';
import { DeployService } from './deploy.service';

@ApiTags('deploy')
@Controller()
export class DeployController {
  constructor(private readonly deployService: DeployService) {}

  @ApiSecurity('deploy-api-key')
  @ApiBody({ type: DeployBodyDto })
  @ApiOkResponse({ description: 'Enfileira um deploy' })
  @UseGuards(DeployApiKeyGuard)
  @Post('deploy')
  async createDeploy(@Body() data: DeployBodyDto, @Req() req: ApiKeyRequest) {
    if (data.image && req.apiKey?.scope === 'operator') {
      throw new ForbiddenException(
        'Chave operator não pode escolher a imagem do deploy',
      );
    }
    return this.deployService.enqueueDeploy(data);
  }

  @ApiSecurity('deploy-api-key')
  @ApiBody({ type: DeployBodyDto })
  @ApiOkResponse({ description: 'Enfileira a destruição do deploy' })
  @UseGuards(DeployApiKeyGuard)
  @Post('deploy/destroy')
  async destroy(@Body() body: DeployBodyDto, @Req() req: ApiKeyRequest) {
    if (req.apiKey?.scope === 'operator') {
      throw new ForbiddenException('Chave operator não pode remover instâncias');
    }
    return this.deployService.enqueueDestroy(body.project, body.branch);
  }
}
