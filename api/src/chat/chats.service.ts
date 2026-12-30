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
import { MlsGroup } from 'src/encryption/mls-group.entity';
import { User } from 'src/user/entities/user.entity';
import { IUser, toPublicUser } from 'src/user/entities/user.interface';
import { withPhotoPrivacy } from 'src/user/photo-privacy';
import { Block } from './entities/block.entity';
import { ChatMember } from './entities/chat-member.entity';
import { Chat } from './entities/chat.entity';
import { Message } from './entities/message.entity';
import { WatermarkLog } from './entities/watermark-log.entity';
import {
  ChatFolder,
  ChatStateChange,
  ChatSummary,
  MemberDto,
  MessageInfoEntry,
  MyChatState,
  Receipts,
  SystemEvent,
  UpdatePayload,
  DEFAULT_PRIVACY,
  Privacy,
} from './chat.types';
import { toMessageDtos } from './chat.mappers';
import { Addressed, UpdatesService } from './updates.service';

const LIST_PAGE = 30;
/** Pinned chats per person (product-spec.md §1.2). */
export const PIN_LIMIT = 5;
/** "Mute: Always". Postgres could store infinity, but a JavaScript Date can't hold it. */
const MUTED_FOREVER = new Date('9999-12-31T00:00:00Z');
const MUTE_MS = { '8h': 8 * 3600_000, '1w': 7 * 24 * 3600_000 } as const;
const MAX_GROUP_NAME = 60;
const MAX_GROUP_DESCRIPTION = 500;

export class ChatRuleError extends Error {
  constructor(
    message: string,
    /** For refusals a client acts on: `epoch` (catch up, encrypt again), `encrypt`, or `keys`. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** One member's watermarks and receipts setting, for working out everyone's ticks. */
interface WatermarkRow {
  chatId: number;
  userId: number;
  delivered: number;
  read: number;
  receipts: boolean;
  kind: string;
}

/** What `viewerId` sees: the lowest watermarks among the chat's other members. */
function earliest(a: Date | null, b: Date | null): Date | null {
  if (!a || !b) {
    return a ?? b;
  }
  return a < b ? a : b;
}

function receiptsOf(rows: WatermarkRow[], viewerId: number): Receipts {
  const others = rows.filter((r) => r.userId !== viewerId);
  if (others.length === 0) {
    return { deliveredUpTo: 0, readUpTo: 0 };
  }
  const viewer = rows.find((r) => r.userId === viewerId);
  // Read receipts off works both ways in a direct chat; groups always count reads (§3.1).
  const hidden =
    others[0].kind === 'direct' &&
    (viewer?.receipts === false || others.some((o) => !o.receipts));
  return {
    deliveredUpTo: Math.min(
      ...others.map((o) => Math.max(o.delivered, o.read)),
    ),
    readUpTo: hidden ? 0 : Math.min(...others.map((o) => o.read)),
  };
}

/**
 * When a chat last moved in one person's list (m: chat_member, c: chat). For a former member, a
 * group's activity ends when they did.
 */
export const ACTIVITY = `COALESCE(m."leftAt", m."activityAt", c."lastActivityAt")`;

/** What one chat looks the same in for everyone it's announced to, loaded once for all of them. */
interface SharedLoads {
  viewerIds: number[];
  loads: Map<string, Promise<unknown>>;
}

const directKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Settings about chats and appearance (product-spec.md §7). */
export interface ChatPreferences {
  keepArchived: boolean;
  enterToSend: boolean;
  /** Strangers' first messages wait to be accepted (§2.3). */
  messageRequests: boolean;
  theme: 'system' | 'light' | 'dark';
  textSize: 'small' | 'default' | 'large';
}

@Injectable()
export class ChatsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(ChatMember)
    private readonly members: Repository<ChatMember>,
    private readonly updates: UpdatesService,
  ) {}

  /**
   * Your chats, newest activity first, a page at a time. The first page also carries every
   * pinned chat, so pins show even when they're old.
   */
  async list(
    userId: number,
    before?: { lastActivityAt: string; id: number },
    folder: ChatFolder = 'main',
  ): Promise<{
    chats: ChatSummary[];
    next: { lastActivityAt: string; id: number } | null;
  }> {
    const query = this.members
      .createQueryBuilder('m')
      .innerJoin('m.chat', 'c')
      .select(['m.chatId'])
      .where('m.userId = :userId', { userId })
      .andWhere('c.deletedAt IS NULL')
      .andWhere(`(m.hiddenAt IS NULL OR ${ACTIVITY} > m.hiddenAt)`)
      .andWhere(
        folder === 'requests'
          ? `m.status = 'request' AND NOT EXISTS (SELECT 1 FROM block b WHERE b."blockerId" = m."userId" AND b."blockedId" = c."createdById")`
          : "m.status <> 'request'",
      )
      .andWhere(
        folder === 'archived'
          ? 'm.archivedAt IS NOT NULL'
          : folder === 'main'
            ? 'm.archivedAt IS NULL'
            : '1 = 1',
      )
      .addSelect(ACTIVITY, 'activity')
      .orderBy('activity', 'DESC')
      .addOrderBy('c.id', 'DESC')
      .limit(LIST_PAGE + 1);
    if (before) {
      query.andWhere(`(${ACTIVITY}, c.id) < (:at, :id)`, {
        at: before.lastActivityAt,
        id: before.id,
      });
    }
    const page = (await query.getMany()).map((m) => m.chatId);
    const hasMore = page.length > LIST_PAGE;
    const ids = page.slice(0, LIST_PAGE);
    if (!before && folder === 'main') {
      const pinned = await this.members.find({
        where: {
          userId,
          status: In(['active', 'left', 'removed']),
          pinnedAt: Not(IsNull()),
        },
        select: { chatId: true },
      });
      for (const { chatId } of pinned) {
        if (!ids.includes(chatId)) {
          ids.push(chatId);
        }
      }
    }
    const chats = await this.summaries(userId, ids);
    const last = chats.find((c) => c.id === ids[LIST_PAGE - 1]);
    return {
      chats,
      next:
        hasMore && last
          ? {
              lastActivityAt: new Date(last.lastActivityAt).toISOString(),
              id: last.id,
            }
          : null,
    };
  }

  /** What the folder rows show: how many archived chats, and how many of them are unread. */
  async folders(userId: number) {
    const [row]: { count: string; unread: string }[] =
      await this.dataSource.query(
        `SELECT COUNT(*) AS count,
                COUNT(*) FILTER (WHERE m."markedUnread" OR EXISTS (
                  SELECT 1 FROM message msg
                   WHERE msg."chatId" = m."chatId"
                     AND msg.id > GREATEST(m."lastReadMessageId", m."clearedBeforeMessageId")
                     AND msg."senderId" IS NOT NULL AND msg."senderId" <> $1
                     AND msg."deletedForAllAt" IS NULL
                     AND NOT EXISTS (SELECT 1 FROM message_hidden h
                                      WHERE h."messageId" = msg.id AND h."userId" = $1))) AS unread
           FROM chat_member m
           JOIN chat c ON c.id = m."chatId"
          WHERE m."userId" = $1 AND m.status = 'active'
            AND m."archivedAt" IS NOT NULL AND c."deletedAt" IS NULL
            AND (m."hiddenAt" IS NULL OR ${ACTIVITY} > m."hiddenAt")`,
        [userId],
      );
    const [requests]: { count: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS count
         FROM chat_member m
         JOIN chat c ON c.id = m."chatId"
        WHERE m."userId" = $1 AND m.status = 'request' AND c."deletedAt" IS NULL
          AND NOT EXISTS (SELECT 1 FROM block b WHERE b."blockerId" = m."userId" AND b."blockedId" = c."createdById")
          AND (m."hiddenAt" IS NULL OR ${ACTIVITY} > m."hiddenAt")`,
      [userId],
    );
    return {
      archived: { count: Number(row.count), unread: Number(row.unread) },
      requests: { count: Number(requests.count) },
    };
  }

  /**
   * Pins, archives, mutes or marks chats read or unread for one person, and records a
   * `chat.state` update for each, in one transaction. Rules (product-spec.md §1.2–1.7):
   * at most PIN_LIMIT pins; pinning unarchives; archiving unpins; only direct and self chats
   * can be deleted (a group is left first).
   */
  async changeState(
    userId: number,
    chatIds: number[],
    change: ChatStateChange,
  ): Promise<{ chats: ChatSummary[]; updates: Addressed[] }> {
    return this.dataSource.transaction(async (manager) => {
      // One change at a time per person, so two devices can't pin past the limit together.
      await manager.query('SELECT pg_advisory_xact_lock(1, $1)', [userId]);
      const rows = await manager.find(ChatMember, {
        where: {
          userId,
          chatId: In(chatIds),
          status: In(['active', 'left', 'removed', 'request']),
        },
      });
      if (rows.length !== chatIds.length) {
        throw new ChatRuleError("You're not a member of that chat.");
      }
      const now = new Date();
      let receipts: { userId: number; payload: UpdatePayload }[] = [];
      const accepted: { userId: number; payload: UpdatePayload }[] = [];

      if ('accept' in change) {
        if (rows.some((r) => r.status !== 'request')) {
          throw new ChatRuleError('That is not a message request.');
        }
        await manager.update(
          ChatMember,
          { chatId: In(chatIds), userId },
          { status: 'active' },
        );
        accepted.push(
          ...(await this.announceAccepted(manager, userId, chatIds)),
        );
      } else if ('pin' in change) {
        if (change.pin) {
          // In request order: the query returns rows in no fixed order.
          const toPin = rows
            .filter((r) => !r.pinnedAt)
            .sort(
              (a, b) => chatIds.indexOf(a.chatId) - chatIds.indexOf(b.chatId),
            );
          const pinned = await manager.find(ChatMember, {
            where: { userId, status: 'active', pinnedAt: Not(IsNull()) },
            select: { chatId: true, pinOrder: true },
          });
          // Notes to self doesn't count towards the limit.
          const selfIds = new Set(
            (
              await manager.find(Chat, {
                where: {
                  id: In([...pinned, ...toPin].map((r) => r.chatId)),
                  kind: 'self',
                },
                select: { id: true },
              })
            ).map((c) => c.id),
          );
          const counted = (list: { chatId: number }[]) =>
            list.filter((r) => !selfIds.has(r.chatId)).length;
          if (counted(pinned) + counted(toPin) > PIN_LIMIT) {
            throw new ChatRuleError(
              `You can pin up to ${PIN_LIMIT} chats. Unpin one to pin this.`,
            );
          }
          let order = Math.max(0, ...pinned.map((p) => p.pinOrder ?? 0));
          for (const row of toPin) {
            await manager.update(
              ChatMember,
              { chatId: row.chatId, userId },
              { pinnedAt: now, pinOrder: ++order, archivedAt: null },
            );
          }
        } else {
          await manager.update(
            ChatMember,
            { chatId: In(chatIds), userId },
            { pinnedAt: null, pinOrder: null },
          );
        }
      } else if ('archive' in change) {
        await manager.update(
          ChatMember,
          { chatId: In(chatIds), userId },
          change.archive
            ? { archivedAt: now, pinnedAt: null, pinOrder: null }
            : { archivedAt: null },
        );
      } else if ('mute' in change) {
        const until =
          change.mute === null
            ? null
            : change.mute === 'always'
              ? MUTED_FOREVER
              : new Date(now.getTime() + MUTE_MS[change.mute]);
        await manager.update(
          ChatMember,
          { chatId: In(chatIds), userId },
          { mutedUntil: until },
        );
      } else if ('clear' in change || 'delete' in change) {
        const chats = await manager.find(Chat, {
          where: { id: In(chatIds) },
          select: { id: true, kind: true },
        });
        if (
          'delete' in change &&
          chats.some(
            (c) =>
              c.kind === 'group' &&
              rows.find((r) => r.chatId === c.id).status === 'active',
          )
        ) {
          throw new ChatRuleError(
            'To delete a group, leave it first. Your other chats were not changed.',
          );
        }
        // Everything so far is cleared and read; a deleted chat also leaves the list.
        receipts = await this.withReceipts(manager, chatIds, async () => {
          await manager.query(
            `UPDATE chat_member m
                SET "clearedBeforeMessageId" = GREATEST(m."clearedBeforeMessageId", COALESCE(c."lastMessageId", 0)),
                    "lastReadMessageId" = CASE WHEN m.status = 'request' THEN m."lastReadMessageId"
                      ELSE GREATEST(m."lastReadMessageId", COALESCE(c."lastMessageId", 0)) END,
                    "lastDeliveredMessageId" = CASE WHEN m.status = 'request' THEN m."lastDeliveredMessageId"
                      ELSE GREATEST(m."lastDeliveredMessageId", COALESCE(c."lastMessageId", 0)) END,
                    "markedUnread" = false
               FROM chat c
              WHERE c.id = m."chatId" AND m."userId" = $1 AND m."chatId" = ANY($2)`,
            [userId, chatIds],
          );
        });
        if ('delete' in change) {
          await manager.update(
            ChatMember,
            { chatId: In(chatIds), userId },
            { hiddenAt: now, pinnedAt: null, pinOrder: null, archivedAt: null },
          );
        }
      } else if (change.unread) {
        await manager.update(
          ChatMember,
          { chatId: In(chatIds), userId },
          { markedUnread: true },
        );
      } else {
        // Mark as read: up to each chat's last message.
        receipts = await this.withReceipts(manager, chatIds, async () => {
          await manager.query(
            `UPDATE chat_member m
                SET "lastReadMessageId" = GREATEST(m."lastReadMessageId", COALESCE(c."lastMessageId", 0)),
                    "lastDeliveredMessageId" = GREATEST(m."lastDeliveredMessageId", COALESCE(c."lastMessageId", 0)),
                    "markedUnread" = false
               FROM chat c
              WHERE c.id = m."chatId" AND m."userId" = $1 AND m."chatId" = ANY($2)
                AND m.status <> 'request'`,
            [userId, chatIds],
          );
        });
      }

      const chats = await this.summaries(userId, chatIds, manager);
      const updates = await this.updates.append(manager, [
        ...chats.map((chat) => ({
          userId,
          payload: {
            type: 'chat.state' as const,
            data: {
              chatId: chat.id,
              me: chat.me,
              unreadCount: chat.unreadCount,
            },
          },
        })),
        ...receipts,
        ...accepted,
      ]);
      return { chats, updates };
    });
  }

  /** `userId` accepted these requests: the people who sent them no longer wait. */
  async announceAccepted(
    manager: EntityManager,
    userId: number,
    chatIds: number[],
  ): Promise<{ userId: number; payload: UpdatePayload }[]> {
    const entries: { userId: number; payload: UpdatePayload }[] = [];
    for (const chatId of chatIds) {
      for (const id of await this.activeMemberIds(chatId, manager)) {
        const theirs =
          id !== userId ? await this.summary(id, chatId, manager) : null;
        if (theirs) {
          entries.push({
            userId: id,
            payload: {
              type: 'chat.state',
              data: { chatId, me: theirs.me, unreadCount: theirs.unreadCount },
            },
          });
        }
      }
    }
    return entries;
  }

  /**
   * Puts your pinned chats in a new order. `chatIds` must be exactly the chats pinned now, so a
   * device with a stale list can't drop or add a pin by reordering.
   */
  async reorderPins(
    userId: number,
    chatIds: number[],
  ): Promise<{ chats: ChatSummary[]; updates: Addressed[] }> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(1, $1)', [userId]);
      const pinned = await manager.find(ChatMember, {
        where: { userId, status: 'active', pinnedAt: Not(IsNull()) },
        select: { chatId: true },
      });
      const current = new Set(pinned.map((p) => p.chatId));
      if (
        chatIds.length !== current.size ||
        chatIds.some((id) => !current.has(id))
      ) {
        throw new ChatRuleError(
          'Your pinned chats changed on another device. Try again.',
        );
      }
      for (const [index, chatId] of chatIds.entries()) {
        await manager.update(
          ChatMember,
          { chatId, userId },
          { pinOrder: index + 1 },
        );
      }
      const chats = await this.summaries(userId, chatIds, manager);
      const updates = await this.updates.append(
        manager,
        chats.map((chat) => ({
          userId,
          payload: {
            type: 'chat.state' as const,
            data: {
              chatId: chat.id,
              me: chat.me,
              unreadCount: chat.unreadCount,
            },
          },
        })),
      );
      return { chats, updates };
    });
  }

  private async watermarkRows(
    manager: EntityManager,
    chatIds: number[],
  ): Promise<WatermarkRow[]> {
    if (chatIds.length === 0) {
      return [];
    }
    return manager.query(
      `SELECT m."chatId", m."userId", m."lastDeliveredMessageId" AS delivered,
              m."lastReadMessageId" AS read, COALESCE(s."readReceipts", true) AS receipts, c.kind
         FROM chat_member m
         JOIN chat c ON c.id = m."chatId"
         LEFT JOIN user_settings s ON s."userId" = m."userId"
        WHERE m."chatId" = ANY($1) AND m.status IN ('active', 'request')`,
      [chatIds],
    );
  }

  /**
   * Makes changes to a chat's members, watermarks and newest message take turns until the
   * transaction ends. Take it before writing to the chat's row, so two changes can't deadlock.
   */
  async lockChats(manager: EntityManager, chatIds: number[]) {
    // Always in the same order, so two changes to several chats can't deadlock either.
    await manager.query(
      'SELECT pg_advisory_xact_lock(2, id) FROM unnest($1::int[]) AS id',
      [[...chatIds].sort((a, b) => a - b)],
    );
  }

  /**
   * Whether all these people have an account, and keeps it so until the transaction ends: someone
   * deleting theirs at this moment waits, or is waited for. Take it after `lockChats`.
   */
  async holdPeople(manager: EntityManager, userIds: number[]) {
    const ids = [...new Set(userIds)];
    const people: unknown[] = await manager.query(
      `SELECT 1 FROM "user" WHERE "Id" = ANY($1) AND "deletedAt" IS NULL
        ORDER BY "Id" FOR KEY SHARE`,
      [ids],
    );
    return people.length === ids.length;
  }

  /**
   * Runs a change to watermarks (or to who has receipts on) and returns a `receipt` update for
   * every member whose ticks moved because of it. Locks the chats: of two people reading at the
   * same moment, the second must see the first's read, or neither would move the ticks.
   */
  async withReceipts(
    manager: EntityManager,
    chatIds: number[],
    run: () => Promise<void>,
  ): Promise<{ userId: number; payload: UpdatePayload }[]> {
    await this.lockChats(manager, chatIds);
    const before = await this.watermarkRows(manager, chatIds);
    await run();
    const after = await this.watermarkRows(manager, chatIds);
    await this.logMoves(manager, before, after);
    const entries: { userId: number; payload: UpdatePayload }[] = [];
    for (const chatId of chatIds) {
      // Who may see other ticks now, by the messages it's about: most of a group has the same.
      const moved = new Map<string, { range: number[]; people: number[] }>();
      const receipts = new Map<number, Receipts>();
      const was = before.filter((r) => r.chatId === chatId);
      const now = after.filter((r) => r.chatId === chatId);
      for (const { userId } of now) {
        const a = receiptsOf(was, userId);
        const b = receiptsOf(now, userId);
        if (a.deliveredUpTo === b.deliveredUpTo && a.readUpTo === b.readUpTo) {
          continue;
        }
        const values = [
          a.deliveredUpTo,
          a.readUpTo,
          b.deliveredUpTo,
          b.readUpTo,
        ];
        const range = [Math.min(...values), Math.max(...values)];
        const same = moved.get(range.join()) ?? { range, people: [] };
        same.people.push(userId);
        moved.set(range.join(), same);
        receipts.set(userId, b);
      }
      // Only worth telling them if one of their own messages changed tick.
      for (const { range, people } of moved.values()) {
        const senders: { senderId: number }[] = await manager.query(
          `SELECT DISTINCT "senderId" FROM message
            WHERE "chatId" = $1 AND id > $2 AND id <= $3 AND "senderId" = ANY($4)`,
          [chatId, ...range, people],
        );
        for (const { senderId } of senders) {
          entries.push({
            userId: senderId,
            payload: {
              type: 'receipt',
              data: { chatId, ...receipts.get(senderId) },
            },
          });
        }
      }
    }
    return entries;
  }

  /** Records each watermark that moved, and when, for message info. */
  private async logMoves(
    manager: EntityManager,
    before: WatermarkRow[],
    after: WatermarkRow[],
  ) {
    const moves: {
      chatId: number;
      userId: number;
      kind: 'd' | 'r';
      upTo: number;
    }[] = [];
    for (const row of after) {
      const was = before.find(
        (b) => b.chatId === row.chatId && b.userId === row.userId,
      );
      if (row.delivered > (was?.delivered ?? 0)) {
        moves.push({
          chatId: row.chatId,
          userId: row.userId,
          kind: 'd',
          upTo: row.delivered,
        });
      }
      if (row.read > (was?.read ?? 0)) {
        moves.push({
          chatId: row.chatId,
          userId: row.userId,
          kind: 'r',
          upTo: row.read,
        });
      }
    }
    if (moves.length > 0) {
      await manager.insert(WatermarkLog, moves);
    }
  }

  /**
   * Message info for your own message (ux-design.md §3.6): for each other member, whether and
   * when it reached them and when they read it. Reads follow the receipts rules: hidden both ways
   * in a direct chat when either side turned them off, and in groups counted but not shown for
   * people who turned them off.
   */
  async messageInfo(
    userId: number,
    messageId: number,
  ): Promise<{ entries: MessageInfoEntry[]; readCount: number }> {
    const message = await this.dataSource.manager.findOne(Message, {
      where: { id: messageId },
    });
    if (!message || message.senderId !== userId || message.kind === 'system') {
      throw new ChatRuleError('Info is only shown for your own messages.');
    }
    const rows = await this.watermarkRows(this.dataSource.manager, [
      message.chatId,
    ]);
    if (!rows.some((r) => r.userId === userId)) {
      throw new ChatRuleError('Info is only shown for your own messages.');
    }
    const me = rows.find((r) => r.userId === userId);
    const others = rows.filter((r) => r.userId !== userId);
    const direct = others[0]?.kind === 'direct';
    const times: { userId: number; kind: 'd' | 'r'; at: Date }[] =
      await this.dataSource.query(
        `SELECT "userId", kind, MIN("at") AS at FROM watermark_log
          WHERE "chatId" = $1 AND "upTo" >= $2 AND "userId" = ANY($3)
          GROUP BY "userId", kind`,
        [message.chatId, messageId, others.map((o) => o.userId)],
      );
    const users = await withPhotoPrivacy(
      this.dataSource,
      await this.dataSource.manager.find(User, {
        where: { Id: In(others.map((o) => o.userId)) },
      }),
      userId,
    );
    let readCount = 0;
    const entries = others.map((o): MessageInfoEntry => {
      const at = (kind: 'd' | 'r') =>
        times.find((t) => t.userId === o.userId && t.kind === kind)?.at ?? null;
      const read = o.read >= messageId;
      const shared = direct ? me?.receipts !== false && o.receipts : o.receipts;
      if (read && (shared || !direct)) {
        readCount++;
      }
      const delivered = read || o.delivered >= messageId;
      return {
        user: toPublicUser(users.find((u) => u.Id === o.userId)),
        delivered,
        // Reading delivers too, so the earlier of the two moves.
        deliveredAt: delivered ? earliest(at('d'), at('r')) : null,
        read: read && shared,
        readAt: read && shared ? at('r') : null,
      };
    });
    return { entries, readCount };
  }

  /**
   * A device received messages in a chat up to `upTo` (capped at the chat's newest, so a
   * device can't mark future messages delivered). A waiting message request counts too: its sender
   * sees delivered, never read (§2.3). Returns the `receipt` updates for the others.
   */
  async markDelivered(
    manager: EntityManager,
    chatId: number,
    userId: number,
    upTo: number,
  ) {
    return this.withReceipts(manager, [chatId], async () => {
      await manager.query(
        `UPDATE chat_member m
            SET "lastDeliveredMessageId" = GREATEST(m."lastDeliveredMessageId", LEAST($3::int, COALESCE(c."lastMessageId", 0)))
           FROM chat c
          WHERE c.id = m."chatId" AND m."chatId" = $1 AND m."userId" = $2
            AND m.status IN ('active', 'request')`,
        [chatId, userId, upTo],
      );
    });
  }

  async summary(userId: number, chatId: number, manager?: EntityManager) {
    return (await this.summaries(userId, [chatId], manager))[0] ?? null;
  }

  /**
   * Full summaries for one viewer: members, last visible message, unread count and own state.
   * Doing the same chats for several people in a row, pass `shared`.
   */
  async summaries(
    userId: number,
    chatIds: number[],
    manager: EntityManager = this.dataSource.manager,
    shared: SharedLoads = { viewerIds: [userId], loads: new Map() },
  ): Promise<ChatSummary[]> {
    if (chatIds.length === 0) {
      return [];
    }
    const once = <T>(what: string, load: () => Promise<T>): Promise<T> => {
      if (!shared.loads.has(what)) {
        shared.loads.set(what, load());
      }
      return shared.loads.get(what) as Promise<T>;
    };
    // Copies, because a former member's is changed below.
    const chats = (
      await once('chats', () =>
        manager.find(Chat, { where: { id: In(chatIds) } }),
      )
    ).map((chat) => ({ ...chat }));
    const members = await once('members', () =>
      manager.find(ChatMember, {
        where: { chatId: In(chatIds) },
        relations: { user: true },
      }),
    );
    const mine = new Map(
      members.filter((m) => m.userId === userId).map((m) => [m.chatId, m]),
    );
    const photoPrivacy = await once('privacy', () =>
      this.privacyOf([...new Set(members.map((m) => m.userId))], manager),
    );

    // Someone who left or was removed sees nothing that happened afterwards, and what someone
    // you blocked writes moves nothing.
    for (const chat of chats) {
      const own = mine.get(chat.id);
      if (own?.leftAfterMessageId) {
        chat.lastMessageId = own.leftAfterMessageId;
        chat.lastActivityAt = own.leftAt!;
      } else if (own?.activityAt) {
        chat.lastActivityAt = own.activityAt;
      }
    }
    const lastIds = chats
      .map((c) => c.lastMessageId)
      .filter((id): id is number => !!id);
    const lastMessages = lastIds.length
      ? await once(`last ${lastIds.join()}`, () =>
          manager.find(Message, {
            where: { id: In(lastIds) },
            relations: { sender: true, replyTo: true },
          }),
        )
      : [];
    const byId = new Map(lastMessages.map((m) => [m.id, m]));
    // "Delete for me" on a chat's last message: its preview is the newest one left.
    const hiddenLast: { userId: number; messageId: number }[] = lastIds.length
      ? await once(`hidden ${lastIds.join()}`, () =>
          manager.query(
            `SELECT "userId", "messageId" FROM message_hidden WHERE "userId" = ANY($1) AND "messageId" = ANY($2)`,
            [shared.viewerIds, lastIds],
          ),
        )
      : [];
    for (const { messageId } of hiddenLast.filter((h) => h.userId === userId)) {
      const hidden = byId.get(messageId);
      if (!hidden) {
        continue;
      }
      const before = await manager
        .createQueryBuilder(Message, 'msg')
        .leftJoinAndSelect('msg.sender', 'sender')
        .leftJoinAndSelect('msg.replyTo', 'replyTo')
        .where('msg.chatId = :chatId', { chatId: hidden.chatId })
        .andWhere(
          `NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h."messageId" = msg.id AND h."userId" = :userId)`,
          { userId },
        )
        .orderBy('msg.id', 'DESC')
        .getOne();
      byId.delete(messageId);
      if (before) {
        byId.set(messageId, before);
      }
    }

    const unread = await once('unread', () =>
      manager
        .createQueryBuilder(Message, 'msg')
        .innerJoin(
          ChatMember,
          'cm',
          'cm.chatId = msg.chatId AND cm.userId IN (:...viewerIds)',
          { viewerIds: shared.viewerIds },
        )
        .select('msg.chatId', 'chatId')
        .addSelect('cm.userId', 'userId')
        .addSelect('COUNT(*)', 'count')
        .where('msg.chatId IN (:...chatIds)', { chatIds })
        .andWhere('msg.id > cm.lastReadMessageId')
        .andWhere('msg.id > cm.clearedBeforeMessageId')
        .andWhere('cm.status = :active', { active: 'active' })
        // System messages ("Maya created the group") never count as unread.
        .andWhere('msg.senderId IS NOT NULL AND msg.senderId <> cm.userId')
        .andWhere('msg.deletedForAllAt IS NULL')
        // Messages hidden for you (sent while you had blocked the sender) never count.
        .andWhere(
          'NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h."messageId" = msg.id AND h."userId" = cm.userId)',
        )
        .groupBy('msg.chatId')
        .addGroupBy('cm.userId')
        .getRawMany<{ chatId: number; userId: number; count: string }>(),
    );
    const unreadBy = new Map(
      unread
        .filter((u) => Number(u.userId) === userId)
        .map((u) => [Number(u.chatId), Number(u.count)]),
    );

    const administered = members
      .filter(
        (m) =>
          m.userId === userId && m.status === 'active' && m.role !== 'member',
      )
      .map((m) => m.chatId);
    const waiting = administered.length
      ? await once(
          'waiting',
          (): Promise<{ chatId: number; count: number }[]> =>
            manager.query(
              `SELECT "chatId", COUNT(*)::int AS count FROM group_join_request
                WHERE "chatId" = ANY($1) AND "declinedAt" IS NULL GROUP BY "chatId"`,
              [chatIds],
            ),
        )
      : [];
    // Only for the groups you run: nobody else is told who is waiting.
    const waitingBy = new Map(
      waiting
        .filter((w) => administered.includes(w.chatId))
        .map((w) => [w.chatId, w.count]),
    );

    const watermarks = await once('watermarks', () =>
      this.watermarkRows(manager, chatIds),
    );
    const blockedByMe = new Set(
      chats.some((c) => c.kind === 'direct')
        ? (
            await manager.find(Block, {
              where: { blockerId: userId },
              select: { blockedId: true },
            })
          ).map((b) => b.blockedId)
        : [],
    );
    const lastDtos = new Map(
      (await toMessageDtos(manager, [...byId.values()], userId)).map((m) => [
        m.id,
        m,
      ]),
    );
    const groups = new Map(
      (
        await once('mls', () =>
          manager.findBy(MlsGroup, { chatId: In(chatIds) }),
        )
      ).map((g) => [g.chatId, { groupId: g.groupId, epoch: g.epoch }]),
    );
    const summaries: ChatSummary[] = [];
    for (const chat of chats) {
      const me = mine.get(chat.id);
      if (!me) {
        continue;
      }
      const last = chat.lastMessageId
        ? byId.get(chat.lastMessageId)
        : undefined;
      const visibleLast =
        last &&
        last.id > me.clearedBeforeMessageId &&
        last.id > me.joinedAfterMessageId
          ? lastDtos.get(last.id)
          : null;
      summaries.push({
        id: chat.id,
        kind: chat.kind,
        title: chat.title,
        description: chat.description,
        avatarUrl: chat.avatarUrl,
        createdAt: chat.createdAt,
        lastActivityAt: chat.lastActivityAt,
        // Former members don't learn who is in the group now.
        members: members
          .filter(
            (m) =>
              m.chatId === chat.id &&
              (m.status === 'active' || m.status === 'request') &&
              (me.status === 'active' || me.status === 'request'),
          )
          .map((m): MemberDto => ({
            ...toPublicUser(m.user),
            avatarUrl:
              m.userId === userId ||
              photoPrivacy.get(m.userId)?.photoVisibility !== 'nobody'
                ? (m.user.avatarUrl ?? null)
                : null,
            role: m.role,
          })),
        lastMessage: visibleLast,
        unreadCount: unreadBy.get(chat.id) ?? 0,
        me: {
          ...myState(me),
          // Only a direct chat can be blocked: the other person is the one you blocked.
          blocked:
            chat.kind === 'direct' &&
            members.some(
              (m) =>
                m.chatId === chat.id &&
                m.userId !== userId &&
                blockedByMe.has(m.userId),
            ),
          awaitingAcceptance:
            chat.kind === 'direct' &&
            members.some(
              (m) =>
                m.chatId === chat.id &&
                m.userId !== userId &&
                m.status === 'request',
            ),
        },
        mls: groups.get(chat.id) ?? null,
        receipts: receiptsOf(
          watermarks.filter((w) => w.chatId === chat.id),
          userId,
        ),
        policies: {
          editInfo: chat.editInfoPolicy,
          addMember: chat.addMemberPolicy,
          send: chat.sendPolicy,
        },
        joinRequests: waitingBy.get(chat.id) ?? 0,
      });
    }
    // Keep the caller's order.
    return chatIds
      .map((id) => summaries.find((s) => s.id === id))
      .filter((s): s is ChatSummary => !!s);
  }

  async isActiveMember(chatId: number, userId: number): Promise<boolean> {
    return this.members.exists({ where: { chatId, userId, status: 'active' } });
  }

  /** Everyone the chat's messages go to: active members and people with a request waiting. */
  async recipientIds(
    chatId: number,
    manager: EntityManager = this.dataSource.manager,
  ) {
    const rows = await manager.find(ChatMember, {
      where: { chatId, status: In(['active', 'request']) },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async activeMemberIds(
    chatId: number,
    manager: EntityManager = this.dataSource.manager,
  ) {
    const rows = await manager.find(ChatMember, {
      where: { chatId, status: 'active' },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async findDirect(
    userId: number,
    otherId: number,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Chat | null> {
    return manager.findOne(Chat, {
      where: { directKey: directKey(userId, otherId) },
    });
  }

  /**
   * Finds or creates your Notes to self (product-spec.md §2.2). A new one is pinned first, and
   * it doesn't count towards the pin limit. Safe when two devices start it at once.
   */
  async findOrCreateSelf(
    manager: EntityManager,
    userId: number,
  ): Promise<{ chat: Chat; created: boolean }> {
    const key = `${userId}`;
    const inserted: { id: number }[] = await manager.query(
      `INSERT INTO "chat" ("kind", "directKey", "createdById") VALUES ('self', $1, $2)
       ON CONFLICT ("directKey") WHERE "directKey" IS NOT NULL DO NOTHING
       RETURNING "id"`,
      [key, userId],
    );
    if (inserted.length) {
      const chatId = inserted[0].id;
      await manager.insert(ChatMember, {
        chatId,
        userId,
        role: 'owner',
        pinnedAt: new Date(),
        pinOrder: 0,
      });
      return {
        chat: await manager.findOneByOrFail(Chat, { id: chatId }),
        created: true,
      };
    }
    return {
      chat: await manager.findOneByOrFail(Chat, { directKey: key }),
      created: false,
    };
  }

  /** Finds or creates the one direct chat for a pair. Safe when both start it at once. */
  async findOrCreateDirect(
    manager: EntityManager,
    userId: number,
    otherId: number,
  ): Promise<{ chat: Chat; created: boolean }> {
    const key = directKey(userId, otherId);
    const inserted: { id: number }[] = await manager.query(
      `INSERT INTO "chat" ("kind", "directKey", "createdById") VALUES ('direct', $1, $2)
       ON CONFLICT ("directKey") WHERE "directKey" IS NOT NULL DO NOTHING
       RETURNING "id"`,
      [key, userId],
    );
    if (inserted.length) {
      const chatId = inserted[0].id;
      // A first message from someone you share no chat with waits in Message requests, unless you
      // turned those off. Someone you blocked always waits there, where it doesn't show.
      const waits =
        !(await this.sharesChat(manager, userId, otherId)) &&
        ((await this.chatFlags(otherId, manager)).messageRequests ||
          (await this.blockersOf(manager, userId, [otherId])).size > 0);
      await manager.insert(ChatMember, [
        { chatId, userId, role: 'member' },
        {
          chatId,
          userId: otherId,
          role: 'member',
          status: waits ? 'request' : 'active',
        },
      ]);
      return {
        chat: await manager.findOneByOrFail(Chat, { id: chatId }),
        created: true,
      };
    }
    return {
      chat: await manager.findOneByOrFail(Chat, { directKey: key }),
      created: false,
    };
  }

  /**
   * A first message: people who turned message requests off get the chat straight away, except
   * from someone they blocked.
   */
  async skipRequests(manager: EntityManager, chatId: number, senderId: number) {
    await manager.query(
      `UPDATE chat_member m SET status = 'active' FROM user_settings s
        WHERE m."chatId" = $1 AND m."userId" <> $2 AND m.status = 'request'
          AND s."userId" = m."userId" AND s."messageRequests" = false
          AND NOT EXISTS (SELECT 1 FROM block b
            WHERE b."blockerId" = m."userId" AND b."blockedId" = $2)`,
      [chatId, senderId],
    );
  }

  /** Creates a group with its creator as owner, and tells every member (`chat.new`). */
  async createGroup(
    creatorId: number,
    input: { title: string; description?: string | null; memberIds: number[] },
    /** Prepares an encrypted group, and says who has to hear of it before the chat itself. */
    encrypt?: (
      manager: EntityManager,
      chatId: number,
      memberIds: number[],
    ) => Promise<{ userId: number; payload: UpdatePayload }[]>,
  ): Promise<{ chat: ChatSummary; memberIds: number[]; updates: Addressed[] }> {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const others = [...new Set(input.memberIds)].filter(
      (id) => Number.isInteger(id) && id !== creatorId,
    );
    if (!title || title.length > MAX_GROUP_NAME || others.length < 2) {
      throw new ChatRuleError(
        'A group needs a name of up to 60 characters and at least two other people. To talk to one person, search for them and send a message.',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      if (!(await this.holdPeople(manager, [creatorId, ...others]))) {
        throw new ChatRuleError("Some of those people couldn't be found.");
      }
      if (!(await this.mayAdd(creatorId, others, manager))) {
        throw new ChatRuleError("Some of those people can't be added.");
      }
      const chat = await manager.save(
        manager.create(Chat, {
          kind: 'group',
          title,
          description:
            input.description?.trim().slice(0, MAX_GROUP_DESCRIPTION) || null,
          createdById: creatorId,
        }),
      );
      await manager.insert(ChatMember, [
        { chatId: chat.id, userId: creatorId, role: 'owner' },
        ...others.map((userId) => ({
          chatId: chat.id,
          userId,
          role: 'member' as const,
        })),
      ]);
      const creator = await manager.findOneByOrFail(User, { Id: creatorId });
      // "Maya created the group" opens the history (§3.10).
      const created = await manager.save(
        manager.create(Message, {
          chatId: chat.id,
          senderId: null,
          kind: 'system',
          body: JSON.stringify({
            type: 'group.created',
            actorId: creatorId,
            title,
            names: { [creatorId]: creator.displayName || creator.username },
          } satisfies SystemEvent),
        }),
      );
      await manager.update(
        Chat,
        { id: chat.id },
        { lastMessageId: created.id, lastActivityAt: created.createdAt },
      );
      const memberIds = [creatorId, ...others];
      const entries = [
        ...((await encrypt?.(manager, chat.id, memberIds)) ?? []),
        ...(await this.announceNew(manager, chat.id, memberIds)),
      ];
      const own = await this.summary(creatorId, chat.id, manager);
      return {
        chat: own,
        memberIds,
        updates: await this.updates.append(manager, entries),
      };
    });
  }

  /** `chat.new` for each member, each with their own view of the chat. */
  async announceNew(
    manager: EntityManager,
    chatId: number,
    memberIds: number[],
  ): Promise<{ userId: number; payload: UpdatePayload }[]> {
    const entries: { userId: number; payload: UpdatePayload }[] = [];
    const shared: SharedLoads = { viewerIds: memberIds, loads: new Map() };
    for (const userId of memberIds) {
      const [chat] = await this.summaries(userId, [chatId], manager, shared);
      if (chat) {
        entries.push({ userId, payload: { type: 'chat.new', data: { chat } } });
      }
    }
    return entries;
  }

  /**
   * Marks messages up to `upTo` as read (and so delivered) for this person, capped at the chat's
   * newest message. Returns the new state, or null, and the `receipt` updates for the others.
   */
  async markRead(
    manager: EntityManager,
    chatId: number,
    userId: number,
    upTo: number,
  ) {
    let affected = 0;
    const receipts = await this.withReceipts(manager, [chatId], async () => {
      const result: unknown[] = await manager.query(
        `UPDATE chat_member m
            SET "lastReadMessageId" = GREATEST(m."lastReadMessageId", LEAST($3::int, COALESCE(c."lastMessageId", 0))),
                "lastDeliveredMessageId" = GREATEST(m."lastDeliveredMessageId", LEAST($3::int, COALESCE(c."lastMessageId", 0))),
                "markedUnread" = false
           FROM chat c
          WHERE c.id = m."chatId" AND m."chatId" = $1 AND m."userId" = $2 AND m.status = 'active'`,
        [chatId, userId, upTo],
      );
      affected = Number(result[1] ?? 0);
    });
    return {
      chat: affected ? await this.summary(userId, chatId, manager) : null,
      receipts,
    };
  }

  /** Your read receipts setting (product-spec.md §5.4); on unless you turned it off. */
  /**
   * Search in three groups, up to `limit` each, with `hasMore` for "Show all" (architecture §6.2).
   * People you blocked, or who blocked you, never show. Photos follow each person's privacy.
   */
  async search(userId: number, query: string, limit = 5) {
    const needle = query.normalize('NFKC').trim().toLowerCase().slice(0, 50);
    const empty = { contacts: [], groups: [], people: [] };
    if (!needle) {
      return {
        ...empty,
        hasMore: { contacts: false, groups: false, people: false },
      };
    }
    const like = needle.replace(/[\\%_]/g, (c) => `\\${c}`);
    // Among everyone, short searches match the start of a username only; longer ones match
    // anywhere. Your contacts are few enough to match anywhere from the first letter.
    const sharing = `SELECT y."userId" FROM chat_member x JOIN chat_member y ON y."chatId" = x."chatId"
                      WHERE x."userId" = $1 AND x.status = 'active' AND y.status = 'active'`;
    const people = (contact: boolean) =>
      this.dataSource.query(
        `SELECT u."Id", u.username, u."displayName", u."avatarUrl",
                COALESCE(s."photoVisibility", 'everyone') AS photo
           FROM "user" u LEFT JOIN user_settings s ON s."userId" = u."Id"
          WHERE u."Id" <> $1
            AND NOT EXISTS (SELECT 1 FROM block b WHERE (b."blockerId" = $1 AND b."blockedId" = u."Id")
                                                      OR (b."blockerId" = u."Id" AND b."blockedId" = $1))
            AND ${contact ? `u."Id" IN (${sharing})` : `NOT EXISTS (${sharing} AND y."userId" = u."Id")`}
            AND (u."usernameKey" LIKE $2 || '%'
                 OR ($3 AND (u."usernameKey" LIKE '%' || $2 || '%' OR lower(u."displayName") LIKE '%' || $2 || '%')))
          ORDER BY (u."usernameKey" LIKE $2 || '%') DESC, u."usernameKey"
          LIMIT ${limit + 1}`,
        [userId, like, contact || needle.length >= 3],
      );
    const [contacts, strangers, groups]: Record<string, unknown>[][] =
      await Promise.all([
        people(true),
        people(false),
        this.dataSource.query(
          `SELECT c.id, c.title, c."avatarUrl",
                  (SELECT count(*)::int FROM chat_member m WHERE m."chatId" = c.id AND m.status = 'active') AS members
             FROM chat c JOIN chat_member me ON me."chatId" = c.id AND me."userId" = $1 AND me.status = 'active'
            WHERE c.kind = 'group'
              AND (lower(c.title) LIKE '%' || $2 || '%'
                   OR EXISTS (SELECT 1 FROM chat_member m JOIN "user" u ON u."Id" = m."userId"
                               WHERE m."chatId" = c.id AND m.status = 'active' AND m."userId" <> $1
                                 AND (u."usernameKey" LIKE '%' || $2 || '%' OR lower(u."displayName") LIKE '%' || $2 || '%')))
            ORDER BY c."lastActivityAt" DESC
            LIMIT ${limit + 1}`,
          [userId, like],
        ),
      ]);
    const shown = (
      rows: Record<string, unknown>[],
      seen: 'contacts' | 'people',
    ) =>
      rows.slice(0, limit).map((u) => ({
        Id: u.Id,
        username: u.username,
        displayName: u.displayName ?? null,
        // A contact sees every photo but "Nobody"; a stranger only sees "Everyone".
        avatarUrl:
          u.photo === 'everyone' ||
          (seen === 'contacts' && u.photo === 'contacts')
            ? (u.avatarUrl ?? null)
            : null,
      }));
    return {
      contacts: shown(contacts, 'contacts'),
      groups: groups.slice(0, limit),
      people: shown(strangers, 'people'),
      hasMore: {
        contacts: contacts.length > limit,
        groups: groups.length > limit,
        people: strangers.length > limit,
      },
    };
  }

  /** These people without the photos `viewerId` (or, without one, a shared chat) may not see. */
  withPhotoPrivacy<T extends IUser>(users: T[], viewerId?: number) {
    return withPhotoPrivacy(this.dataSource, users, viewerId);
  }

  /**
   * Privacy choices of these people; anyone who never changed them has the defaults. Inside a
   * transaction, pass its manager: a second connection could wait forever for a free one.
   */
  async privacyOf(
    ids: number[],
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Map<number, Privacy>> {
    const rows: (Privacy & { userId: number })[] = ids.length
      ? await manager.query(
          `SELECT "userId", "lastSeenVisibility", "photoVisibility", "groupAddPolicy", "callPolicy"
             FROM user_settings WHERE "userId" = ANY($1)`,
          [ids],
        )
      : [];
    const byId = new Map(rows.map((r) => [r.userId, r]));
    return new Map(
      ids.map((id) => [id, byId.get(id) ?? { ...DEFAULT_PRIVACY }]),
    );
  }

  /** Changes some privacy choices. Unknown or malformed values are refused, not ignored. */
  async setPrivacy(userId: number, change: Record<string, unknown>) {
    const allowed: Record<keyof Privacy, string[]> = {
      lastSeenVisibility: ['everyone', 'contacts', 'nobody'],
      photoVisibility: ['everyone', 'contacts', 'nobody'],
      groupAddPolicy: ['everyone', 'contacts'],
      callPolicy: ['everyone', 'contacts', 'nobody'],
    };
    const keys = Object.keys(change) as (keyof Privacy)[];
    for (const key of keys) {
      if (!allowed[key]?.includes(change[key] as string)) {
        throw new ChatRuleError('That privacy choice is not available.');
      }
    }
    for (const key of keys) {
      // The key comes from the fixed list above, never from the request.
      await this.dataSource.query(
        `INSERT INTO user_settings ("userId", "${key}") VALUES ($1, $2)
         ON CONFLICT ("userId") DO UPDATE SET "${key}" = EXCLUDED."${key}"`,
        [userId, change[key]],
      );
    }
  }

  /** Of the person's contacts, who may see their online status and last seen (and they theirs). */
  async presenceAudience(userId: number, contacts?: number[]) {
    const ids = contacts ?? (await this.contactIds(userId));
    const privacy = await this.privacyOf([userId, ...ids]);
    if (privacy.get(userId)?.lastSeenVisibility === 'nobody') {
      return [];
    }
    return ids.filter((id) => privacy.get(id)?.lastSeenVisibility !== 'nobody');
  }

  /** Whether `adderId` may put all of these people in a group: their rule allows it, and none blocked them. */
  async mayAdd(
    adderId: number,
    ids: number[],
    manager: EntityManager,
  ): Promise<boolean> {
    if ((await this.blockersOf(manager, adderId, ids)).size > 0) {
      return false;
    }
    const privacy = await this.privacyOf(ids, manager);
    const contactsOnly = ids.filter(
      (id) => privacy.get(id)?.groupAddPolicy !== 'everyone',
    );
    if (contactsOnly.length === 0) {
      return true;
    }
    const [{ sharing }]: { sharing: number }[] = await manager.query(
      `SELECT COUNT(DISTINCT y."userId")::int AS sharing
         FROM chat_member x JOIN chat_member y ON y."chatId" = x."chatId"
        WHERE x."userId" = $1 AND y."userId" = ANY($2) AND x.status = 'active' AND y.status = 'active'`,
      [adderId, contactsOnly],
    );
    return sharing === new Set(contactsOnly).size;
  }

  /** How chats behave and look (the switches default to on, the theme to the system's). */
  async chatFlags(
    userId: number,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<ChatPreferences> {
    const [row]: ChatPreferences[] = await manager.query(
      `SELECT "keepArchived", "enterToSend", "messageRequests", theme, "textSize" FROM user_settings WHERE "userId" = $1`,
      [userId],
    );
    return (
      row ?? {
        keepArchived: true,
        enterToSend: true,
        messageRequests: true,
        theme: 'system',
        textSize: 'default',
      }
    );
  }

  /** The key is one of the fixed names below, never text from the request. */
  async setChatFlag<K extends keyof ChatPreferences>(
    userId: number,
    key: K,
    value: ChatPreferences[K],
  ) {
    await this.dataSource.query(
      `INSERT INTO user_settings ("userId", "${key}") VALUES ($1, $2)
       ON CONFLICT ("userId") DO UPDATE SET "${key}" = EXCLUDED."${key}"`,
      [userId, value],
    );
  }

  /** Writes when the person last had a connection (once per real session end). */
  async recordLastSeen(userId: number, at: Date) {
    await this.dataSource.query(
      `UPDATE "user" SET "lastSeenAt" = $2 WHERE "Id" = $1 AND "deletedAt" IS NULL`,
      [userId, at],
    );
  }

  async lastSeenAt(userId: number): Promise<Date | null> {
    const [row]: { lastSeenAt: Date | null }[] = await this.dataSource.query(
      `SELECT "lastSeenAt" FROM "user" WHERE "Id" = $1`,
      [userId],
    );
    return row?.lastSeenAt ?? null;
  }

  async lastSeenAmong(userIds: number[]): Promise<Map<number, Date | null>> {
    const rows: { Id: number; lastSeenAt: Date | null }[] =
      await this.dataSource.query(
        `SELECT "Id", "lastSeenAt" FROM "user" WHERE "Id" = ANY($1)`,
        [userIds],
      );
    return new Map(rows.map((row) => [Number(row.Id), row.lastSeenAt]));
  }

  async readReceipts(userId: number): Promise<boolean> {
    const [row]: { readReceipts: boolean }[] = await this.dataSource.query(
      `SELECT "readReceipts" FROM user_settings WHERE "userId" = $1`,
      [userId],
    );
    return row?.readReceipts ?? true;
  }

  /**
   * Turns read receipts on or off. It works both ways in direct chats, so the ticks on both
   * sides of each of your direct chats may change: those people get `receipt` updates.
   */
  async setReadReceipts(
    userId: number,
    on: boolean,
  ): Promise<{ updates: Addressed[] }> {
    return this.dataSource.transaction(async (manager) => {
      const direct: { chatId: number }[] = await manager.query(
        `SELECT m."chatId" FROM chat_member m JOIN chat c ON c.id = m."chatId"
          WHERE m."userId" = $1 AND m.status = 'active' AND c.kind = 'direct'`,
        [userId],
      );
      const entries = await this.withReceipts(
        manager,
        direct.map((d) => d.chatId),
        async () => {
          await manager.query(
            `INSERT INTO user_settings ("userId", "readReceipts") VALUES ($1, $2)
             ON CONFLICT ("userId") DO UPDATE SET "readReceipts" = EXCLUDED."readReceipts"`,
            [userId, on],
          );
        },
      );
      return { updates: await this.updates.append(manager, entries) };
    });
  }

  /** Whether two people are in an active chat together (they are contacts). */
  async sharesChat(manager: EntityManager, a: number, b: number) {
    const rows: unknown[] = await manager.query(
      `SELECT 1 FROM chat_member x JOIN chat_member y ON y."chatId" = x."chatId"
        WHERE x."userId" = $1 AND y."userId" = $2 AND x.status = 'active' AND y.status = 'active' LIMIT 1`,
      [a, b],
    );
    return rows.length > 0;
  }

  /** Who has blocked this person, among the given people. */
  async blockersOf(
    manager: EntityManager,
    userId: number,
    among: number[],
  ): Promise<Set<number>> {
    if (among.length === 0) {
      return new Set();
    }
    const rows = await manager.find(Block, {
      where: { blockedId: userId, blockerId: In(among) },
    });
    return new Set(rows.map((r) => r.blockerId));
  }

  /** Every block between any two of these people, in either direction. */
  blocksAmong(
    userIds: number[],
    manager: EntityManager = this.dataSource.manager,
  ) {
    return manager.find(Block, {
      where: { blockerId: In(userIds), blockedId: In(userIds) },
    });
  }

  async hasBlocked(
    userId: number,
    otherId: number,
    manager: EntityManager = this.dataSource.manager,
  ) {
    return manager.exists(Block, {
      where: { blockerId: userId, blockedId: otherId },
    });
  }

  /**
   * Blocks someone. A message request from them is deleted at the same time. Your other devices
   * learn through `chat.state`. They aren't told (product-spec.md §5.2).
   */
  async block(userId: number, otherId: number) {
    if (!Number.isInteger(otherId) || otherId === userId) {
      throw new ChatRuleError("That person couldn't be blocked.");
    }
    if (
      !(await this.dataSource.manager.exists(User, { where: { Id: otherId } }))
    ) {
      throw new ChatRuleError("That person couldn't be found.");
    }
    await this.dataSource.manager.upsert(
      Block,
      { blockerId: userId, blockedId: otherId },
      ['blockerId', 'blockedId'],
    );
    return this.announceBlock(userId, otherId, true);
  }

  async unblock(userId: number, otherId: number) {
    await this.dataSource.manager.delete(Block, {
      blockerId: userId,
      blockedId: otherId,
    });
    return this.announceBlock(userId, otherId, false);
  }

  private async announceBlock(
    userId: number,
    otherId: number,
    blocked: boolean,
  ) {
    const direct = await this.findDirect(userId, otherId);
    if (!direct) {
      return { updates: [] as Addressed[] };
    }
    if (blocked) {
      const mine = await this.members.findOneBy({ chatId: direct.id, userId });
      if (mine?.status === 'request') {
        const { updates } = await this.changeState(userId, [direct.id], {
          delete: true,
        });
        return { updates };
      }
    }
    return this.dataSource.transaction(async (manager) => {
      const chat = await this.summary(userId, direct.id, manager);
      const updates = chat
        ? await this.updates.append(manager, [
            {
              userId,
              payload: {
                type: 'chat.state' as const,
                data: {
                  chatId: chat.id,
                  me: chat.me,
                  unreadCount: chat.unreadCount,
                },
              },
            },
          ])
        : [];
      return { updates };
    });
  }

  async blockedPeople(userId: number) {
    const rows = await this.dataSource.manager.find(Block, {
      where: { blockerId: userId },
      order: { createdAt: 'DESC' },
    });
    if (rows.length === 0) {
      return [];
    }
    const users = await withPhotoPrivacy(
      this.dataSource,
      await this.dataSource.manager.find(User, {
        where: { Id: In(rows.map((r) => r.blockedId)) },
      }),
      userId,
    );
    return rows
      .map((r) => users.find((u) => u.Id === r.blockedId))
      .filter((u) => !!u)
      .map((u) => toPublicUser(u));
  }

  /**
   * Everyone who shares at least one chat with the user: the people who see their presence. With
   * `among`, only those of these people, which is much less work for someone in many groups.
   */
  async contactIds(userId: number, among?: number[]): Promise<number[]> {
    const rows: { id: number }[] = await this.dataSource.query(
      `SELECT DISTINCT other."userId" AS id
         FROM chat_member mine
         JOIN chat_member other ON other."chatId" = mine."chatId"
        WHERE mine."userId" = $1 AND other."userId" <> $1
          AND mine.status = 'active' AND other.status = 'active'
          ${among ? 'AND other."userId" = ANY($2)' : ''}
          AND NOT EXISTS (
            SELECT 1 FROM block b
             WHERE (b."blockerId" = $1 AND b."blockedId" = other."userId")
                OR (b."blockerId" = other."userId" AND b."blockedId" = $1))`,
      among ? [userId, among] : [userId],
    );
    return rows.map((row) => Number(row.id));
  }
}

function myState(m: ChatMember): MyChatState {
  return {
    role: m.role,
    status: m.status,
    pinnedAt: m.pinnedAt,
    pinOrder: m.pinOrder,
    archivedAt: m.archivedAt,
    mutedUntil: m.mutedUntil,
    markedUnread: m.markedUnread,
    lastDeliveredMessageId: m.lastDeliveredMessageId,
    lastReadMessageId: m.lastReadMessageId,
    clearedBeforeMessageId: m.clearedBeforeMessageId,
    hiddenAt: m.hiddenAt,
    blocked: false,
    awaitingAcceptance: false,
  };
}
