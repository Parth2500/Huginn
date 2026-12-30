import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { RateLimiter } from 'src/rate-limits/rate-limiter';
import { User } from 'src/user/entities/user.entity';
import { ChatMember } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { Block } from './entities/block.entity';
import { MessageHidden } from './entities/message-hidden.entity';
import { MessageReaction } from './entities/message-reaction.entity';
import { Message } from './entities/message.entity';
import { SavedMessage } from './entities/saved-message.entity';
import { MessageDto, UpdatePayload } from './chat.types';
import { toMessageDtos } from './chat.mappers';
import { ChatRuleError, ChatsService } from './chats.service';
import { bytesOf, encryptionEnabled } from './mls.service';
import { EncryptionService } from 'src/encryption/encryption.service';
import { MlsGroup } from 'src/encryption/mls-group.entity';
import { can } from './group-policy';
import { Addressed, UpdatesService } from './updates.service';

export const MAX_MESSAGE_LENGTH = 2000;
/** Room for the longest message in any script, a quote and MLS's own bytes. */
const MAX_CIPHERTEXT_BYTES = 16 * 1024;
/** How long after sending you can edit a message or delete it for everyone. */
export const UNSEND_WINDOW_MS = 15 * 60 * 1000;
const HISTORY_PAGE = 30;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Plain text, or for an encrypted chat a ciphertext and the MLS epoch it was made in. */
export interface MessageContent {
  text?: unknown;
  ciphertext?: unknown;
  epoch?: unknown;
  /** In a group: the `membersVersion` it was encrypted for. */
  members?: unknown;
}

export interface SendInput extends MessageContent {
  senderId: number;
  clientMessageId: string;
  /**
   * Exactly one of these: an existing chat, or a person (a direct chat, created on first send;
   * yourself means Notes to self).
   */
  chatId?: number;
  toUserId?: number;
  /** Quoting a message in the same chat (product-spec.md §3.2). */
  replyToMessageId?: number;
}

export interface SendResult {
  message: MessageDto;
  chatId: number;
  /** True for a direct chat's first message: the other person learns of the chat now. */
  createdChat: boolean;
  /** True when this clientMessageId was sent before: nothing new was stored or announced. */
  duplicate: boolean;
  updates: Addressed[];
}

@Injectable()
export class MessagesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chatsService: ChatsService,
    private readonly updatesService: UpdatesService,
    private readonly encryption: EncryptionService,
    private readonly limiter: RateLimiter,
    @InjectRepository(Message) private readonly messages: Repository<Message>,
  ) {}

  /**
   * Stores a message and records `message.new` for every member, in one transaction. Retrying
   * with the same clientMessageId returns the original message and records nothing new.
   */
  async send(input: SendInput): Promise<SendResult> {
    const content = parseContent(input);
    if (!UUID.test(input.clientMessageId ?? '')) {
      throw new ChatRuleError('Each message needs a clientMessageId (a UUID).');
    }

    const earlier = await this.sentBefore(this.dataSource.manager, input);
    if (earlier) {
      return earlier;
    }

    return this.dataSource.transaction(async (manager) => {
      let chatId = input.chatId;
      let createdChat = false;
      if (input.toUserId !== undefined) {
        if (!Number.isInteger(input.toUserId)) {
          throw new ChatRuleError("That person couldn't be found.");
        }
        await this.refuseNewPlainChat(manager, input.senderId, input.toUserId);
        if (input.toUserId === input.senderId) {
          // Writing to yourself: Notes to self.
          const own = await this.chatsService.findOrCreateSelf(
            manager,
            input.senderId,
          );
          chatId = own.chat.id;
          createdChat = own.created;
        } else {
          const other = await manager.findOne(User, {
            where: { Id: input.toUserId },
          });
          if (!other) {
            throw new ChatRuleError("That person couldn't be found.");
          }
          const direct = await this.chatsService.findOrCreateDirect(
            manager,
            input.senderId,
            other.Id,
          );
          if (direct.created) {
            this.limiter.take('newChat', input.senderId);
          }
          chatId = direct.chat.id;
          createdChat = direct.created;
        }
      }
      if (!Number.isInteger(chatId)) {
        throw new ChatRuleError("You're not a member of that chat.");
      }
      await this.chatsService.lockChats(manager, [chatId]);
      // A retry on a new connection can overtake the first try: only one gets past the lock.
      const first = await this.sentBefore(manager, input);
      if (first) {
        return first;
      }
      const memberIds = await this.chatsService.recipientIds(chatId, manager);
      if (!memberIds.includes(input.senderId)) {
        throw new ChatRuleError("You're not a member of that chat.");
      }
      const direct = await this.checkMaySend(manager, chatId, input.senderId);
      const encrypted = await this.checkContent(manager, chatId, content);
      // Making an encrypted chat told the other person nothing yet; its first message does.
      createdChat ||=
        encrypted &&
        !(await manager.exists(Message, { where: { chatId, kind: 'text' } }));
      if (encrypted && createdChat) {
        await this.chatsService.skipRequests(manager, chatId, input.senderId);
      }
      // In a direct chat, people who blocked the sender get nothing: the message is stored (the
      // sender keeps their copy, with one tick) but hidden for them and never delivered.
      const blockers = direct
        ? await this.chatsService.blockersOf(manager, input.senderId, memberIds)
        : new Set<number>();
      const deliverIds = memberIds.filter((id) => !blockers.has(id));

      const replyTo = await this.replyTarget(
        manager,
        chatId,
        input.senderId,
        input.replyToMessageId,
      );
      const saved = await manager.save(
        manager.create(Message, {
          chatId: chatId,
          senderId: input.senderId,
          clientMessageId: input.clientMessageId,
          kind: 'text',
          body: content.text,
          ciphertext: content.ciphertext,
          replyToMessageId: replyTo,
        }),
      );
      if (blockers.size > 0) {
        // No activity for them: the chat keeps its place in their list, and stays deleted.
        await manager.query(
          `UPDATE chat_member m SET "activityAt" = c."lastActivityAt" FROM chat c
            WHERE c.id = m."chatId" AND m."chatId" = $1 AND m."userId" = ANY($2) AND m."activityAt" IS NULL`,
          [chatId, [...blockers]],
        );
      }
      await manager.update(
        Chat,
        { id: chatId },
        { lastMessageId: saved.id, lastActivityAt: saved.createdAt },
      );
      // Sending reads everything before it (the others' ticks may turn read), and a hidden
      // chat comes back for everyone.
      const receipts = await this.chatsService.withReceipts(
        manager,
        [chatId],
        async () => {
          await manager.update(
            ChatMember,
            { chatId, userId: input.senderId },
            { lastReadMessageId: saved.id, lastDeliveredMessageId: saved.id },
          );
        },
      );
      await manager.update(
        ChatMember,
        {
          chatId,
          status: In(['active', 'request']),
          ...(blockers.size > 0 && { userId: Not(In([...blockers])) }),
        },
        { hiddenAt: null, activityAt: null },
      );
      // People who chose not to keep chats archived get this one back in their list.
      const unarchivedResult: unknown = await manager.query(
        `UPDATE chat_member m SET "archivedAt" = NULL FROM user_settings s
          WHERE m."chatId" = $1 AND m."userId" = ANY($2) AND m."userId" <> $3
            AND m."archivedAt" IS NOT NULL AND s."userId" = m."userId" AND s."keepArchived" = false
        RETURNING m."userId"`,
        [chatId, deliverIds, input.senderId],
      );
      // Postgres answers an UPDATE ... RETURNING with [rows, count].
      const unarchived = (
        Array.isArray((unarchivedResult as unknown[])[0])
          ? (unarchivedResult as unknown[])[0]
          : unarchivedResult
      ) as { userId: number }[];
      if (blockers.size > 0) {
        await manager.insert(
          MessageHidden,
          [...blockers].map((userId) => ({ userId, messageId: saved.id })),
        );
      }
      // Replying to a message request accepts it.
      const accepted = await manager.update(
        ChatMember,
        { chatId, userId: input.senderId, status: 'request' },
        { status: 'active' },
      );

      const withSender = await manager.findOneOrFail(Message, {
        where: { id: saved.id },
        relations: { sender: true, replyTo: true },
      });
      const [message] = await toMessageDtos(manager, [withSender]);

      const entries: { userId: number; payload: UpdatePayload }[] = [];
      if (createdChat) {
        entries.push(
          ...(await this.chatsService.announceNew(manager, chatId, deliverIds)),
        );
      }
      if (accepted.affected) {
        const mine = await this.chatsService.summary(
          input.senderId,
          chatId,
          manager,
        );
        if (mine) {
          entries.push({
            userId: input.senderId,
            payload: {
              type: 'chat.state',
              data: { chatId, me: mine.me, unreadCount: mine.unreadCount },
            },
          });
        }
        entries.push(
          ...(await this.chatsService.announceAccepted(
            manager,
            input.senderId,
            [chatId],
          )),
        );
      }
      for (const { userId } of unarchived) {
        const theirs = await this.chatsService.summary(userId, chatId, manager);
        if (theirs) {
          entries.push({
            userId,
            payload: {
              type: 'chat.state',
              data: { chatId, me: theirs.me, unreadCount: theirs.unreadCount },
            },
          });
        }
      }
      for (const userId of deliverIds) {
        entries.push({
          userId,
          payload: { type: 'message.new', data: { message } },
        });
      }
      entries.push(...receipts);
      const updates = await this.updatesService.append(manager, entries);
      return {
        message,
        chatId: chatId,
        createdChat,
        duplicate: false,
        updates,
      };
    });
  }

  /** The outcome of a send this clientMessageId already had, or null. */
  private async sentBefore(
    manager: EntityManager,
    { senderId, clientMessageId }: SendInput,
  ): Promise<SendResult | null> {
    const existing = await manager.findOne(Message, {
      where: { senderId, clientMessageId },
      relations: { sender: true, replyTo: true },
    });
    if (!existing) {
      return null;
    }
    const [message] = await toMessageDtos(manager, [existing]);
    return {
      message,
      chatId: existing.chatId,
      createdChat: false,
      duplicate: true,
      updates: [],
    };
  }

  /**
   * Who has each of these messages: members, and people with a request waiting, but nobody who
   * deleted or cleared it, joined after it, or had blocked its sender.
   */
  private async holders(
    manager: EntityManager,
    messageIds: number[],
  ): Promise<{ messageId: number; userId: number }[]> {
    return manager.query(
      `SELECT msg.id AS "messageId", m."userId"
         FROM message msg JOIN chat_member m ON m."chatId" = msg."chatId"
        WHERE msg.id = ANY($1) AND m.status IN ('active', 'request')
          AND msg.id > GREATEST(m."joinedAfterMessageId", m."clearedBeforeMessageId")
          AND NOT EXISTS (SELECT 1 FROM message_hidden h
                           WHERE h."messageId" = msg.id AND h."userId" = m."userId")`,
      [messageIds],
    );
  }

  /**
   * Once encryption is on, two people who both have keys can't start a plain chat, whatever the
   * client asks: an old app or a bug must not quietly skip encryption. Someone who was blocked is
   * let through, because they are told the other person has no devices.
   */
  private async refuseNewPlainChat(
    manager: EntityManager,
    senderId: number,
    otherId: number,
  ) {
    if (!encryptionEnabled()) {
      return;
    }
    const devices = await this.encryption.liveDevices(
      senderId,
      [senderId, otherId],
      manager,
    );
    if (
      ![senderId, otherId].every((id) => devices.some((d) => d.userId === id))
    ) {
      return;
    }
    const key =
      senderId === otherId
        ? `${senderId}`
        : [senderId, otherId].sort((a, b) => a - b).join(':');
    if (!(await manager.exists(Chat, { where: { directKey: key } }))) {
      throw new ChatRuleError(
        'New chats with this person are encrypted. Update Huginn to start one.',
        'encrypt',
      );
    }
  }

  /** An encrypted chat takes only ciphertext, from its current epoch; any other chat only text. */
  private async checkContent(
    manager: EntityManager,
    chatId: number,
    content: {
      text: string | null;
      ciphertext: Buffer | null;
      epoch: unknown;
      members: unknown;
    },
  ): Promise<boolean> {
    const group = await manager.findOneBy(MlsGroup, { chatId });
    if (group && !content.ciphertext) {
      throw new ChatRuleError(
        'This chat is encrypted. Update Huginn to write here.',
        'encrypt',
      );
    }
    if (!group && content.ciphertext) {
      throw new ChatRuleError("This chat isn't encrypted.");
    }
    if (group && content.epoch !== group.epoch) {
      throw new ChatRuleError(
        'The keys of this chat changed. Try again.',
        'epoch',
      );
    }
    if (
      group &&
      content.members !== group.membersVersion &&
      (await manager.existsBy(Chat, { id: chatId, kind: 'group' }))
    ) {
      throw new ChatRuleError(
        'The people in this group changed. Try again.',
        'members',
      );
    }
    return !!group;
  }

  /**
   * Announcement groups take messages from admins only, and you can't write to someone you
   * blocked. Returns whether this is a direct chat.
   */
  private async checkMaySend(
    manager: EntityManager,
    chatId: number,
    senderId: number,
  ) {
    const chat = await manager.findOneByOrFail(Chat, { id: chatId });
    if (chat.deletedAt) {
      throw new ChatRuleError('That group was deleted.');
    }
    if (chat.kind === 'direct') {
      const others = (
        await this.chatsService.recipientIds(chatId, manager)
      ).filter((id) => id !== senderId);
      if (
        await manager.exists(User, {
          where: { Id: In(others), deletedAt: Not(IsNull()) },
        })
      ) {
        throw new ChatRuleError('This person deleted their account.');
      }
      if (
        others.length > 0 &&
        (await manager.exists(Block, {
          where: { blockerId: senderId, blockedId: In(others) },
        }))
      ) {
        throw new ChatRuleError(
          'You blocked this person. Unblock them to send a message.',
        );
      }
      return true;
    }
    if (chat.kind !== 'group') {
      return false;
    }
    const member = await manager.findOneByOrFail(ChatMember, {
      chatId,
      userId: senderId,
    });
    if (!can('send', member.role, chat)) {
      throw new ChatRuleError('Only admins can send messages here.');
    }
    return false;
  }

  /** The message a reply quotes: in the same chat, visible to the sender, and not a system line. */
  private async replyTarget(
    manager: EntityManager,
    chatId: number,
    senderId: number,
    replyToMessageId: number | undefined,
  ): Promise<number | null> {
    if (replyToMessageId === undefined || replyToMessageId === null) {
      return null;
    }
    const [target, member] = await Promise.all([
      manager.findOne(Message, { where: { id: Number(replyToMessageId) } }),
      manager.findOne(ChatMember, { where: { chatId, userId: senderId } }),
    ]);
    if (
      !target ||
      !member ||
      target.chatId !== chatId ||
      target.kind === 'system' ||
      target.id <=
        Math.max(member.joinedAfterMessageId, member.clearedBeforeMessageId)
    ) {
      throw new ChatRuleError(
        "The message you're replying to couldn't be found.",
      );
    }
    return target.id;
  }

  /**
   * History, newest first, `before` a message id (keyset paging: cost doesn't grow with depth).
   * Respects the reader's join point, clear point and "delete for me".
   */
  async page(
    chatId: number,
    userId: number,
    before?: number,
  ): Promise<{ messages: MessageDto[]; hasMore: boolean }> {
    const member = await this.dataSource.manager.findOne(ChatMember, {
      where: { chatId, userId },
    });
    if (!member) {
      throw new ChatRuleError("You're not a member of that chat.");
    }
    const floor = Math.max(
      member.clearedBeforeMessageId,
      member.joinedAfterMessageId,
    );
    const query = this.messages
      .createQueryBuilder('m')
      .leftJoinAndSelect('m.sender', 'sender')
      .leftJoinAndSelect('m.replyTo', 'replyTo')
      .where('m.chatId = :chatId', { chatId })
      .andWhere('m.id > :floor', { floor })
      .andWhere(
        `NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h."messageId" = m.id AND h."userId" = :userId)`,
        { userId },
      )
      .orderBy('m.id', 'DESC')
      .limit(HISTORY_PAGE + 1);
    if (before) {
      query.andWhere('m.id < :before', { before });
    }
    if (member.leftAfterMessageId) {
      query.andWhere('m.id <= :ceiling', {
        ceiling: member.leftAfterMessageId,
      });
    }
    const rows = await query.getMany();
    return {
      messages: await toMessageDtos(
        this.dataSource.manager,
        rows.slice(0, HISTORY_PAGE),
        userId,
      ),
      hasMore: rows.length > HISTORY_PAGE,
    };
  }

  async hiddenFor(userId: number, messageIds: number[]): Promise<Set<number>> {
    if (messageIds.length === 0) {
      return new Set();
    }
    const rows = await this.dataSource.manager.find(MessageHidden, {
      where: { userId, messageId: In(messageIds) },
    });
    return new Set(rows.map((r) => r.messageId));
  }

  /**
   * Edits your own message within 15 minutes of sending it (product-spec.md §3.3), and records
   * `message.edited` for every member.
   */
  async edit(
    userId: number,
    messageId: number,
    input: MessageContent,
  ): Promise<{ message: MessageDto; updates: Addressed[] }> {
    const content = parseContent(input);
    return this.dataSource.transaction(async (manager) => {
      const message = await manager.findOne(Message, {
        where: { id: messageId },
      });
      const member =
        message &&
        (await manager.findOne(ChatMember, {
          where: { chatId: message.chatId, userId, status: 'active' },
        }));
      if (!message || !member || message.senderId !== userId) {
        throw new ChatRuleError('You can only edit your own messages.');
      }
      if (message.kind !== 'text' || message.deletedForAllAt) {
        throw new ChatRuleError("That message can't be edited.");
      }
      if (Date.now() - message.createdAt.getTime() > UNSEND_WINDOW_MS) {
        throw new ChatRuleError(
          'You can edit a message only within 15 minutes of sending it.',
        );
      }
      // The same lock as sending and commits, so the epoch can't change underneath.
      await this.chatsService.lockChats(manager, [message.chatId]);
      // Locked and read again: deleted for everyone meanwhile, the new words mustn't be stored.
      const current = await manager.findOneOrFail(Message, {
        where: { id: messageId },
        select: {
          id: true,
          body: true,
          ciphertext: true,
          deletedForAllAt: true,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (current.deletedForAllAt) {
        throw new ChatRuleError("That message can't be edited.");
      }
      // Announced twice, an encrypted edit couldn't be decrypted the second time.
      const changed = content.ciphertext
        ? !current.ciphertext?.equals(content.ciphertext)
        : content.text !== current.body;
      if (changed) {
        await this.checkContent(manager, message.chatId, content);
        const { affected } = await manager.update(
          Message,
          // Not if it was deleted a moment ago: its text is gone for good.
          { id: messageId, deletedForAllAt: IsNull() },
          {
            body: content.text,
            ciphertext: content.ciphertext,
            editedAt: new Date(),
          },
        );
        if (!affected) {
          throw new ChatRuleError("That message can't be edited.");
        }
      }
      const [edited] = await toMessageDtos(manager, [
        await manager.findOneOrFail(Message, {
          where: { id: messageId },
          relations: { sender: true, replyTo: true },
        }),
      ]);
      if (!changed) {
        return { message: edited, updates: [] };
      }
      // Like sending: in a direct chat, someone who blocked the sender never gets the new words.
      if (
        await manager.existsBy(Chat, { id: message.chatId, kind: 'direct' })
      ) {
        const blockers = await this.chatsService.blockersOf(
          manager,
          userId,
          await this.chatsService.recipientIds(message.chatId, manager),
        );
        if (blockers.size > 0) {
          await manager
            .createQueryBuilder()
            .insert()
            .into(MessageHidden)
            .values([...blockers].map((id) => ({ userId: id, messageId })))
            .orIgnore()
            .execute();
        }
      }
      const updates = await this.updatesService.append(
        manager,
        (await this.holders(manager, [messageId])).map((holder) => ({
          userId: holder.userId,
          payload: {
            type: 'message.edited' as const,
            data: { message: edited },
          },
        })),
      );
      return { message: edited, updates };
    });
  }

  /**
   * Delete for me (hidden on your devices only) or for everyone (product-spec.md §3.4). For
   * everyone needs every message to be your own and under 15 minutes old, unless you're an
   * admin of the group. All or nothing: one message that can't go stops the request.
   */
  async delete(
    userId: number,
    messageIds: number[],
    scope: 'me' | 'all',
  ): Promise<{ updates: Addressed[] }> {
    return this.dataSource.transaction(async (manager) => {
      const messages = await manager.find(Message, {
        where: { id: In(messageIds) },
      });
      const chatIds = [...new Set(messages.map((m) => m.chatId))];
      const members = await manager.find(ChatMember, {
        where: { userId, chatId: In(chatIds), status: 'active' },
      });
      const memberOf = new Map(members.map((m) => [m.chatId, m]));
      // Messages you can't see count as not found.
      const visible = messages.filter((m) => {
        const member = memberOf.get(m.chatId);
        return (
          member &&
          m.id > member.joinedAfterMessageId &&
          m.id > member.clearedBeforeMessageId
        );
      });
      if (visible.length !== messageIds.length) {
        throw new ChatRuleError("Some of those messages couldn't be found.");
      }
      const byChat = (list: Message[]) =>
        chatIds
          .map((chatId) => ({
            chatId,
            ids: list.filter((m) => m.chatId === chatId).map((m) => m.id),
          }))
          .filter((group) => group.ids.length > 0);

      if (scope === 'me') {
        await manager
          .createQueryBuilder()
          .insert()
          .into(MessageHidden)
          .values(visible.map((m) => ({ userId, messageId: m.id })))
          .orIgnore()
          .execute();
        await manager.delete(SavedMessage, {
          userId,
          messageId: In(visible.map((m) => m.id)),
        });
        return {
          updates: await this.updatesService.append(
            manager,
            byChat(visible).map(({ chatId, ids }) => ({
              userId,
              payload: {
                type: 'message.hidden' as const,
                data: { chatId, messageIds: ids },
              },
            })),
          ),
        };
      }

      const chats = await manager.find(Chat, { where: { id: In(chatIds) } });
      const now = Date.now();
      for (const m of visible) {
        const chat = chats.find((c) => c.id === m.chatId);
        const role = memberOf.get(m.chatId)?.role;
        const admin =
          chat?.kind === 'group' && (role === 'owner' || role === 'admin');
        const ownAndRecent =
          m.senderId === userId &&
          now - m.createdAt.getTime() <= UNSEND_WINDOW_MS;
        if (m.kind === 'system' || (!ownAndRecent && !admin)) {
          throw new ChatRuleError(
            m.senderId === userId
              ? 'You can delete a message for everyone only within 15 minutes of sending it. You can still delete it for yourself.'
              : "Only group admins can delete other people's messages for everyone. You can delete them for yourself.",
          );
        }
      }
      const fresh = visible.filter((m) => !m.deletedForAllAt);
      if (fresh.length > 0) {
        await manager.update(
          Message,
          { id: In(fresh.map((m) => m.id)) },
          // The content goes; the row stays as the tombstone.
          {
            deletedForAllAt: new Date(now),
            deletedById: userId,
            body: '',
            ciphertext: null,
          },
        );
        const ids = { messageId: In(fresh.map((m) => m.id)) };
        await manager.delete(MessageReaction, ids);
        await manager.delete(SavedMessage, ids);
      }
      const deleted = await toMessageDtos(
        manager,
        await manager.find(Message, {
          where: { id: In(fresh.map((m) => m.id)) },
          relations: { sender: true, replyTo: true },
        }),
      );
      const byId = new Map(deleted.map((m) => [m.id, m]));
      const holders = await this.holders(manager, [...byId.keys()]);
      const entries = holders.map(({ messageId, userId: holder }) => ({
        userId: holder,
        payload: {
          type: 'message.deleted' as const,
          data: { message: byId.get(messageId) },
        },
      }));
      return { updates: await this.updatesService.append(manager, entries) };
    });
  }

  /** Marks read: `chat.state` for the reader's own devices, `receipt` for the senders. */
  async markRead(chatId: number, userId: number, upTo: number) {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      const { chat, receipts } = await this.chatsService.markRead(
        manager,
        chatId,
        userId,
        upTo,
      );
      if (!chat) {
        return { chat: null, updates: [] as Addressed[] };
      }
      const updates = await this.updatesService.append(manager, [
        {
          userId,
          payload: {
            type: 'chat.state',
            data: { chatId, me: chat.me, unreadCount: chat.unreadCount },
          },
        },
        ...receipts,
      ]);
      return { chat, updates };
    });
  }

  /** A device received a chat's messages up to `upTo`: the senders' ticks may double. */
  async markDelivered(chatId: number, userId: number, upTo: number) {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      const receipts = await this.chatsService.markDelivered(
        manager,
        chatId,
        userId,
        upTo,
      );
      return { updates: await this.updatesService.append(manager, receipts) };
    });
  }
}

function parseContent({ text, ciphertext, epoch, members }: MessageContent) {
  if (ciphertext !== undefined && ciphertext !== null) {
    if (text !== undefined && text !== null) {
      throw new ChatRuleError('Send either text or a ciphertext, not both.');
    }
    return {
      text: null,
      ciphertext: bytesOf(ciphertext, MAX_CIPHERTEXT_BYTES, 'message'),
      epoch,
      members,
    };
  }
  const body = typeof text === 'string' ? text.trim() : '';
  if (!body || body.length > MAX_MESSAGE_LENGTH) {
    throw new ChatRuleError(
      `Messages must be between 1 and ${MAX_MESSAGE_LENGTH} characters.`,
    );
  }
  return { text: body, ciphertext: null, epoch, members };
}
