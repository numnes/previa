import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AmplifyClickupComment } from '../entities/amplify-clickup-comment.entity';
import { PreviewInstance } from '../entities/preview-instance.entity';
import { SettingsModule } from '../settings/settings.module';
import { DiscordNotificationsService } from './discord-notifications.service';
import { ClickupNotificationsService } from './clickup-notifications.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([PreviewInstance, AmplifyClickupComment]),
    SettingsModule,
  ],
  providers: [DiscordNotificationsService, ClickupNotificationsService],
  exports: [DiscordNotificationsService, ClickupNotificationsService],
})
export class NotificationsModule {}
