import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { UserRole } from '../auth/user-role';
import { CreateScriptDto } from './dto/create-script.dto';
import { UpdateScriptDto } from './dto/update-script.dto';
import { ScriptsService, type ScriptDetail } from './scripts.service';

type AuthedUser = { userId: string; email: string; role: UserRole };

function redactScript(item: ScriptDetail, role: UserRole | undefined): ScriptDetail {
  if (role === 'admin') return item;
  return { ...item, envVars: {} };
}

@ApiTags('scripts')
@Controller('scripts')
export class ScriptsController {
  constructor(private readonly scripts: ScriptsService) {}

  @ApiBearerAuth('jwt')
  @ApiOkResponse({ description: 'Lista scripts de teste' })
  @UseGuards(JwtAuthGuard)
  @Get()
  list() {
    return this.scripts.list();
  }

  @ApiBearerAuth('jwt')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post()
  create(@Body() dto: CreateScriptDto, @Req() req: { user: AuthedUser }) {
    return this.scripts.create(dto).then((row) => redactScript(row, req.user?.role));
  }

  @ApiBearerAuth('jwt')
  @UseGuards(JwtAuthGuard)
  @Get(':id/logs')
  logs(@Param('id') id: string) {
    return this.scripts.logs(id);
  }

  @ApiBearerAuth('jwt')
  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async get(@Param('id') id: string, @Req() req: { user: AuthedUser }) {
    return redactScript(await this.scripts.get(id), req.user?.role);
  }

  @ApiBearerAuth('jwt')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateScriptDto,
    @Req() req: { user: AuthedUser },
  ) {
    return this.scripts.update(id, dto).then((row) => redactScript(row, req.user?.role));
  }

  @ApiBearerAuth('jwt')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.scripts.remove(id);
  }

  @ApiBearerAuth('jwt')
  @UseGuards(JwtAuthGuard)
  @Post(':id/run')
  async run(@Param('id') id: string, @Req() req: { user: AuthedUser }) {
    return redactScript(await this.scripts.run(id), req.user?.role);
  }
}
