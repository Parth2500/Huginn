import 'reflect-metadata';
import { DataSource, DataSourceOptions } from 'typeorm';
import { PendingSignup } from '../auth/pending-signup.entity';
import { Session } from '../auth/session.entity';
import { UserIdentity } from '../auth/user-identity.entity';
import { Block } from '../chat/entities/block.entity';
import { Call } from '../chat/entities/call.entity';
import { ChatMember } from '../chat/entities/chat-member.entity';
import { Chat } from '../chat/entities/chat.entity';
import { GroupInvite } from '../chat/entities/group-invite.entity';
import { GroupJoinRequest } from '../chat/entities/group-join-request.entity';
import { MessageHidden } from '../chat/entities/message-hidden.entity';
import { MessageReaction } from '../chat/entities/message-reaction.entity';
import { Message } from '../chat/entities/message.entity';
import { UserUpdate } from '../chat/entities/user-update.entity';
import { WatermarkLog } from '../chat/entities/watermark-log.entity';
import { UserSettings } from '../user/entities/user-settings.entity';
import { User } from '../user/entities/user.entity';
import { InitialSchema1792524417068 } from './migrations/1792524417068-InitialSchema';
import { SearchAndHistoryIndexes1792524417069 } from './migrations/1792524417069-SearchAndHistoryIndexes';
import { ChatsAndMembers1792524417070 } from './migrations/1792524417070-ChatsAndMembers';
import { Sessions1792601612272 } from './migrations/1792601612272-Sessions';
import { HeimdallIdentities1792603478066 } from './migrations/1792603478066-HeimdallIdentities';
import { WatermarkLog1792864666099 } from './migrations/1792864666099-WatermarkLog';
import { PushSubscriptions1793193166987 } from './migrations/1793193166987-PushSubscriptions';
import { LeftAfterMessage1797000000000 } from './migrations/1797000000000-LeftAfterMessage';
import { DeviceTokens1797300000000 } from './migrations/1797300000000-DeviceTokens';
import { Calls1797400000000 } from './migrations/1797400000000-Calls';
import { TextSize1797500000000 } from './migrations/1797500000000-TextSize';
import { EncryptionDevices1798100000000 } from './migrations/1798100000000-EncryptionDevices';
import { EncryptedChats1798200000000 } from './migrations/1798200000000-EncryptedChats';
import { QuietHours1798500000000 } from './migrations/1798500000000-QuietHours';
import { EncryptedGroups1799500000000 } from './migrations/1799500000000-EncryptedGroups';
import { MlsCommit } from '../encryption/mls-commit.entity';
import { MlsGroup } from '../encryption/mls-group.entity';
import { MlsWelcome } from '../encryption/mls-welcome.entity';
import { Device } from '../encryption/device.entity';
import { KeyPackage } from '../encryption/key-package.entity';
import { Reactions1798300000000 } from './migrations/1798300000000-Reactions';
import { MemberActivity1798800000000 } from './migrations/1798800000000-MemberActivity';
import { GroupInvites1798400000000 } from './migrations/1798400000000-GroupInvites';
import { AccountDeletion1798600000000 } from './migrations/1798600000000-AccountDeletion';
import { Reports1798700000000 } from './migrations/1798700000000-Reports';
import { Moderator, Report } from '../reports/report.entity';
import { SavedMessages1798900000000 } from './migrations/1798900000000-SavedMessages';
import { SavedMessage } from '../chat/entities/saved-message.entity';
import { DeviceToken } from '../notifications/device-token.entity';
import { PushSubscription } from '../notifications/push-subscription.entity';

/**
 * One database configuration for the app and the TypeORM CLI. Schema changes go through
 * migrations in ./migrations; `synchronize` stays off so nothing changes the schema implicitly.
 * Migrations are listed explicitly (add new ones here after `pnpm run migration:generate`), which
 * also lets the test runner load them without a file glob.
 */
export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  url: process.env.DATABASE_URL,
  entities: [
    User,
    UserSettings,
    Chat,
    ChatMember,
    Message,
    MessageHidden,
    MessageReaction,
    SavedMessage,
    Block,
    UserUpdate,
    WatermarkLog,
    Session,
    UserIdentity,
    PendingSignup,
    PushSubscription,
    DeviceToken,
    Device,
    KeyPackage,
    MlsGroup,
    MlsCommit,
    MlsWelcome,
    Call,
    GroupInvite,
    GroupJoinRequest,
    Report,
    Moderator,
  ],
  migrations: [
    InitialSchema1792524417068,
    SearchAndHistoryIndexes1792524417069,
    ChatsAndMembers1792524417070,
    Sessions1792601612272,
    HeimdallIdentities1792603478066,
    WatermarkLog1792864666099,
    PushSubscriptions1793193166987,
    LeftAfterMessage1797000000000,
    DeviceTokens1797300000000,
    Calls1797400000000,
    TextSize1797500000000,
    EncryptionDevices1798100000000,
    EncryptedChats1798200000000,
    Reactions1798300000000,
    GroupInvites1798400000000,
    QuietHours1798500000000,
    AccountDeletion1798600000000,
    Reports1798700000000,
    MemberActivity1798800000000,
    SavedMessages1798900000000,
    EncryptedGroups1799500000000,
  ],
  // gen_random_uuid() is built into Postgres 13+, so no extension is needed for UUID keys.
  uuidExtension: 'pgcrypto',
  migrationsRun: true,
  synchronize: false,
};

export default new DataSource(dataSourceOptions);
