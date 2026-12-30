import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { ChatModule } from 'src/chat/chat.module';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { UserModule } from 'src/user/user.module';
import { AccountController } from './account.controller';
import { DeleteAccountService } from './delete-account.service';
import { ExportService } from './export.service';

/** What a person may do with their data as a whole: take a copy, or delete it all. */
@Module({
  imports: [AuthModule, ChatModule, NotificationsModule, UserModule],
  controllers: [AccountController],
  providers: [DeleteAccountService, ExportService],
})
export class AccountModule {}
