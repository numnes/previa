import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AmplifyService } from './amplify.service';

@Injectable()
export class AmplifyClickupScheduler {
  private readonly log = new Logger(AmplifyClickupScheduler.name);
  private running = false;

  constructor(private readonly amplify: AmplifyService) {}

  @Cron('*/20 * * * *')
  async syncAmplifyClickupComments() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.amplify.syncClickupCommentsForReadyBranches();
      if (result.posted > 0) {
        this.log.log(
          `Amplify ClickUp sync: posted ${result.posted} (checked ${result.checked}, skipped ${result.skipped})`,
        );
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.error(`Amplify ClickUp sync failed: ${msg}`);
    } finally {
      this.running = false;
    }
  }
}
