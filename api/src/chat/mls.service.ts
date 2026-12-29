import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { EncryptionService } from 'src/encryption/encryption.service';
import { MlsCommit } from 'src/encryption/mls-commit.entity';
import { MlsGroup } from 'src/encryption/mls-group.entity';
import { MlsWelcome } from 'src/encryption/mls-welcome.entity';
import { RateLimiter } from 'src/rate-limits/rate-limiter';
import { User } from 'src/user/entities/user.entity';
import { ChatSummary } from './chat.types';
import { ChatRuleError, ChatsService } from './chats.service';
import { ChatMember } from './entities/chat-member.entity';
import { Addressed, UpdatesService } from './updates.service';

/** Commits, welcomes and group infos of a direct chat are a few kB. */
const MAX_HANDSHAKE_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Encrypted chats can be created only once every client can read them (roadmap 2.2). */
export const encryptionEnabled = () => process.env.ENCRYPTED_CHATS === 'true';

/** Bytes a client sent as base64. */
export function bytesOf(value: unknown, max: number, what: string): Buffer {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length % 4 !== 0 ||
    value.length > Math.ceil(max / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    throw new ChatRuleError(`That ${what} can't be used.`);
  }
  return Buffer.from(value, 'base64');
}

const uuidOf = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new ChatRuleError(`Each request needs a ${what} (a UUID).`);
  }
  return value.toLowerCase();
};

/**
 * The MLS Delivery Service (architecture.md §7.2): orders each group's commits and passes on what
 * it can't read. It trusts what a device says a commit does, because it can't look inside.
 */
@Injectable()
export class MlsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    private readonly updates: UpdatesService,
    private readonly encryption: EncryptionService,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Starts an encrypted Notes to self or direct chat. The other person sees nothing until the
   * first message. `created: false` means the chat existed already, so the group made for it is
   * of no use. Asking again with the same groupId is safe.
   */
  async create(
    userId: number,
    sessionId: string,
    input: Record<string, unknown> | undefined,
  ): Promise<{ created: boolean; chat: ChatSummary; updates: Addressed[] }> {
    if (!encryptionEnabled()) {
      throw new ChatRuleError("Encrypted chats aren't available yet.");
    }
    const otherId = Number(input?.toUserId);
    const groupId = uuidOf(input?.groupId, 'groupId');
    const groupInfo = bytesOf(
      input?.groupInfo,
      MAX_HANDSHAKE_BYTES,
      'group info',
    );
    const deviceIds = [
      ...new Set(Array.isArray(input?.deviceIds) ? input.deviceIds : []),
    ] as number[];
    if (!deviceIds.every((id) => Number.isInteger(id))) {
      throw new ChatRuleError("Some of those devices can't be added.");
    }
    const welcome = deviceIds.length
      ? bytesOf(input?.welcome, MAX_HANDSHAKE_BYTES, 'welcome')
      : null;
    // Before the transaction: it uses a connection of its own.
    if (
      Number.isInteger(otherId) &&
      (await this.chats.hasBlocked(userId, otherId))
    ) {
      throw new ChatRuleError(
        'You blocked this person. Unblock them to send a message.',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      const deviceId = await this.deviceOf(sessionId, manager);
      if (
        !Number.isInteger(otherId) ||
        !(await manager.exists(User, { where: { Id: otherId } }))
      ) {
        throw new ChatRuleError("That person couldn't be found.");
      }
      const contacts = await this.chats.sharesChat(manager, userId, otherId);
      const { chat, created } =
        otherId === userId
          ? await this.chats.findOrCreateSelf(manager, userId)
          : await this.chats.findOrCreateDirect(manager, userId, otherId);
      if (!created) {
        const group = await manager.findOneBy(MlsGroup, { chatId: chat.id });
        return {
          created: group?.groupId === groupId,
          chat: await this.chats.summary(userId, chat.id, manager),
          updates: [],
        };
      }
      if (otherId !== userId) {
        this.limiter.take('newChat', userId);
      }
      const allowed = (
        await this.encryption.liveDevices(userId, [userId, otherId], manager)
      ).filter((d) => d.id !== deviceId);
      const added = allowed.filter((d) => deviceIds.includes(d.id));
      if (
        added.length !== deviceIds.length ||
        (otherId !== userId && !added.some((d) => d.userId === otherId))
      ) {
        throw new ChatRuleError("Some of those devices can't be added.");
      }
      await manager.insert(MlsGroup, {
        chatId: chat.id,
        groupId,
        // Making a group is its first commit, also alone. Nobody else was there to receive it.
        epoch: 1,
        groupInfo,
      });
      if (added.length) {
        await manager.insert(
          MlsWelcome,
          added.map((d) => ({ deviceId: d.id, chatId: chat.id, welcome })),
        );
      }
      if (otherId !== userId) {
        await manager.update(
          ChatMember,
          { chatId: chat.id, userId: otherId },
          // Making the chat alone must not turn a stranger into a contact.
          { hiddenAt: () => 'now()', ...(!contacts && { status: 'request' }) },
        );
      }
      const people = [...new Set(added.map((d) => d.userId))];
      const updates = await this.updates.append(manager, [
        ...(await this.chats.announceNew(manager, chat.id, [userId])),
        ...people.map((id) => ({
          userId: id,
          payload: {
            type: 'mls.welcome' as const,
            data: {
              chatId: chat.id,
              deviceIds: added.filter((d) => d.userId === id).map((d) => d.id),
            },
          },
        })),
      ]);
      return {
        created: true,
        chat: await this.chats.summary(userId, chat.id, manager),
        updates,
      };
    });
  }

  /**
   * Moves a group to its next epoch, if the commit was made in the current one. Otherwise
   * `accepted` is false: the device catches up and makes a new commit. A device that lost track
   * joins again by itself with an external commit, which comes through here too.
   */
  async commit(
    userId: number,
    sessionId: string,
    input: Record<string, unknown> | undefined,
  ): Promise<{ accepted: boolean; epoch: number; updates: Addressed[] }> {
    const chatId = Number(input?.chatId);
    const requestId = uuidOf(input?.requestId, 'requestId');
    bytesOf(input?.commit, MAX_HANDSHAKE_BYTES, 'commit');
    const groupInfo = bytesOf(
      input?.groupInfo,
      MAX_HANDSHAKE_BYTES,
      'group info',
    );
    return this.dataSource.transaction(async (manager) => {
      const deviceId = await this.deviceOf(sessionId, manager);
      const group = await this.groupFor(manager, userId, chatId, true);
      const before = await manager.findOneBy(MlsCommit, { chatId, requestId });
      if (before || input?.epoch !== group.epoch) {
        return {
          accepted: before?.deviceId === deviceId,
          epoch: group.epoch,
          updates: [],
        };
      }
      await manager.insert(MlsCommit, {
        chatId,
        epoch: group.epoch,
        deviceId,
        requestId,
      });
      await manager.update(
        MlsGroup,
        { chatId },
        { epoch: group.epoch + 1, groupInfo },
      );
      // Everyone, also someone who blocked the sender: a member who misses a commit is locked out.
      const memberIds = await this.chats.recipientIds(chatId, manager);
      const updates = await this.updates.append(
        manager,
        memberIds.map((id) => ({
          userId: id,
          payload: {
            type: 'mls.commit' as const,
            data: {
              chatId,
              epoch: group.epoch,
              deviceId,
              requestId,
              commit: input.commit as string,
            },
          },
        })),
      );
      return { accepted: true, epoch: group.epoch + 1, updates };
    });
  }

  /** What a device needs to join a chat's group by itself. */
  async group(userId: number, sessionId: string, chatId: number) {
    const manager = this.dataSource.manager;
    await this.deviceOf(sessionId, manager);
    const group = await this.groupFor(manager, userId, chatId, false);
    return {
      groupId: group.groupId,
      epoch: group.epoch,
      groupInfo: group.groupInfo.toString('base64'),
    };
  }

  /** Every encrypted chat of this person, so that a device can see which groups it isn't in. */
  async groups(userId: number) {
    const groups: { chatId: number; groupId: string; epoch: number }[] =
      await this.dataSource.query(
        `SELECT g."chatId", g."groupId", g.epoch FROM mls_group g
           JOIN chat_member m ON m."chatId" = g."chatId"
          WHERE m."userId" = $1 AND m.status IN ('active', 'request')
          ORDER BY g."chatId"`,
        [userId],
      );
    return { groups };
  }

  /** The groups this device was added to and hasn't joined yet, oldest first. */
  async welcomes(sessionId: string) {
    const manager = this.dataSource.manager;
    const rows = await manager.find(MlsWelcome, {
      where: { deviceId: await this.deviceOf(sessionId, manager) },
      order: { chatId: 'ASC' },
    });
    return {
      welcomes: rows.map((row) => ({
        chatId: row.chatId,
        welcome: row.welcome.toString('base64'),
      })),
    };
  }

  /** The device has joined, so its welcome can go. */
  async joined(sessionId: string, chatId: number) {
    const manager = this.dataSource.manager;
    const deviceId = await this.deviceOf(sessionId, manager);
    if (Number.isInteger(chatId)) {
      await manager.delete(MlsWelcome, { deviceId, chatId });
    }
    return {};
  }

  private async deviceOf(sessionId: string, manager: EntityManager) {
    const id = await this.encryption.deviceId(sessionId, manager);
    if (id === null) {
      throw new ChatRuleError('Register this device first.');
    }
    return id;
  }

  private async groupFor(
    manager: EntityManager,
    userId: number,
    chatId: number,
    lock: boolean,
  ): Promise<MlsGroup> {
    if (!Number.isInteger(chatId)) {
      throw new ChatRuleError("You're not a member of that chat.");
    }
    if (lock) {
      await this.chats.lockChats(manager, [chatId]);
    }
    if (!(await this.chats.recipientIds(chatId, manager)).includes(userId)) {
      throw new ChatRuleError("You're not a member of that chat.");
    }
    const group = await manager.findOne(MlsGroup, {
      where: { chatId },
      select: { chatId: true, groupId: true, epoch: true, groupInfo: true },
    });
    if (!group) {
      throw new ChatRuleError("That chat isn't encrypted.");
    }
    return group;
  }
}
