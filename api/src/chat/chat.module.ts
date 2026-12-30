import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { EncryptionModule } from 'src/encryption/encryption.module';
import { User } from 'src/user/entities/user.entity';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { RateLimitsModule } from 'src/rate-limits/rate-limits.module';
import { UserModule } from 'src/user/user.module';
import { CallsService } from './calls.service';
import { ChatGateway } from './chat.gateway';
import { ChatsService } from './chats.service';
import { SearchController } from './search.controller';
import { GroupPhotoController } from './group-photo.controller';
import { GroupsService } from './groups.service';
import { Block } from './entities/block.entity';
import { Call } from './entities/call.entity';
import { ChatMember } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { MessageHidden } from './entities/message-hidden.entity';
import { Message } from './entities/message.entity';
import { WatermarkLog } from './entities/watermark-log.entity';
import { UserUpdate } from './entities/user-update.entity';
import { MessagesService } from './messages.service';
import { ReactionsService } from './reactions.service';
import { MlsService } from './mls.service';
import { UpdatesService } from './updates.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Chat,
      ChatMember,
      Message,
      MessageHidden,
      Block,
      Call,
      UserUpdate,
      WatermarkLog,
      User,
    ]),
    AuthModule,
    EncryptionModule,
    UserModule,
    NotificationsModule,
    RateLimitsModule,
  ],
  controllers: [GroupPhotoController, SearchController],
  providers: [
    ChatGateway,
    CallsService,
    ChatsService,
    GroupsService,
    MessagesService,
    ReactionsService,
    MlsService,
    UpdatesService,
  ],
})
export class ChatModule {}
