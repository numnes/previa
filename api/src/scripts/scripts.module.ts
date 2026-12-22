import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { TestScript } from '../entities/test-script.entity';
import { ScriptsController } from './scripts.controller';
import { ScriptsService } from './scripts.service';

@Module({
  imports: [ConfigModule, AuthModule, TypeOrmModule.forFeature([TestScript])],
  controllers: [ScriptsController],
  providers: [ScriptsService],
})
export class ScriptsModule {}
