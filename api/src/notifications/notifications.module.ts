import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PushSender, WebPushSender } from './push-sender';
import { PushSubscription } from './push-subscription.entity';
import { DeviceSender, FcmSender } from './device-sender';
import { DeviceToken } from './device-token.entity';

@Module({
  imports: [TypeOrmModule.forFeature([PushSubscription, DeviceToken])],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    { provide: PushSender, useClass: WebPushSender },
    { provide: DeviceSender, useClass: FcmSender },
  ],
  exports: [NotificationsService, PushSender, DeviceSender],
})
export class NotificationsModule {}
