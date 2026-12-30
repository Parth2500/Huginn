import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { SessionsService } from 'src/auth/sessions.service';
import { CallsService } from 'src/chat/calls.service';
import { UpdatePayload } from 'src/chat/chat.types';
import { reactionsOf } from 'src/chat/chat.mappers';
import { ChatRuleError, ChatsService } from 'src/chat/chats.service';
import { MessageReaction } from 'src/chat/entities/message-reaction.entity';
import { GroupsService } from 'src/chat/groups.service';
import { Addressed, UpdatesService } from 'src/chat/updates.service';
import { removeAvatarFile } from 'src/user/controller/user.controller';
import { User } from 'src/user/entities/user.entity';
import {
  DELETED_NAME,
  IPublicUser,
  toPublicUser,
} from 'src/user/entities/user.interface';
import { UserEventsService } from 'src/user/services/user-events.service';

interface Outcome {
  updates: Addressed[];
  sessionIds: string[];
  photos: (string | null)[];
  left: IPublicUser;
}

type Entry = { userId: number; payload: UpdatePayload };

/** Most reactions-changed updates one deletion sends; older ones go when a device loads them again. */
const MAX_REACTION_UPDATES = 5000;

const changedJustNow = () =>
  new ConflictException('One of your chats changed just now. Try again.');

/**
 * Deletes an account (product-spec.md §7.1). What goes: everything about the person, their Notes
 * to self, and chats nobody else is in. What stays: the messages they sent to other people, which
 * are in those people's chats, now from "Deleted account".
 *
 * For that the user row stays, emptied and marked `deletedAt`; the username is free again.
 */
@Injectable()
export class DeleteAccountService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly sessions: SessionsService,
    private readonly chats: ChatsService,
    private readonly groups: GroupsService,
    private readonly calls: CallsService,
    private readonly updates: UpdatesService,
    private readonly userEvents: UserEventsService,
  ) {}

  /** The email and password hash, for checking that it's really them. */
  async credentials(userId: number) {
    return this.dataSource.manager.findOneOrFail(User, {
      where: { Id: userId },
      select: { Id: true, email: true, password: true },
    });
  }

  async delete(userId: number): Promise<void> {
    // Before they leave their groups: the people whose apps may show them.
    const audience = await this.chats.contactIds(userId);
    const call = await this.calls.activeFor(userId);
    if (call) {
      await this.calls.end(userId, call.id);
    }
    // Each group is a change of its own. If a later step fails, the account is still there and
    // deleting it again picks up from here.
    await this.leaveGroups(userId);

    const { updates, sessionIds, photos, left } =
      await this.dataSource.transaction((manager) =>
        this.erase(manager, userId),
      );

    sessionIds.forEach((id) => this.sessions.ended.next(id));
    this.userEvents.accountDeleted.next({ user: left, audience, updates });
    await Promise.all(photos.map(removeAvatarFile));
  }

  /** Groups they own go to the longest-serving admin, or failing that, member. */
  private async leaveGroups(userId: number) {
    const mine: { chatId: number; heir: number | null }[] =
      await this.dataSource.query(
        `SELECT m."chatId", (
            SELECT o."userId" FROM chat_member o
             WHERE o."chatId" = m."chatId" AND o."userId" <> $1 AND o.status = 'active'
             ORDER BY (o.role = 'admin') DESC, o."joinedAt", o."userId" LIMIT 1) AS heir
           FROM chat_member m JOIN chat c ON c.id = m."chatId"
          WHERE m."userId" = $1 AND m.status = 'active' AND c.kind = 'group' AND c."deletedAt" IS NULL`,
        [userId],
      );
    for (const { chatId, heir } of mine) {
      try {
        this.groups.changed.next(
          await this.groups.leave(userId, chatId, heir ?? undefined),
        );
      } catch (error) {
        if (error instanceof ChatRuleError) {
          throw changedJustNow();
        }
        throw error;
      }
    }
  }

  private async erase(
    manager: EntityManager,
    userId: number,
  ): Promise<Outcome> {
    const memberships: { chatId: number }[] = await manager.query(
      'SELECT "chatId" FROM chat_member WHERE "userId" = $1',
      [userId],
    );
    const chatIds = memberships.map((m) => m.chatId);
    // Groups they followed an invite link to, and wait to be let into.
    const asked: { chatId: number }[] = await manager.query(
      'SELECT "chatId" FROM group_join_request WHERE "userId" = $1',
      [userId],
    );
    const askedIds = asked.map((a) => a.chatId);
    // Chats before people, the order every other change takes its locks in.
    await this.chats.lockChats(manager, [
      ...new Set([...chatIds, ...askedIds]),
    ]);
    const user = await manager.findOneOrFail(User, {
      where: { Id: userId },
      lock: { mode: 'pessimistic_write' },
    });
    // Another of their devices may have joined or started a chat since the groups were left. Going
    // on would leave that group without its owner. From here on nobody can add them to one.
    const [late]: unknown[] = await manager.query(
      `SELECT 1 FROM chat_member m JOIN chat c ON c.id = m."chatId"
        WHERE m."userId" = $1 AND (m."chatId" <> ALL($2)
          OR (c.kind = 'group' AND c."deletedAt" IS NULL AND m.status = 'active'))
       UNION ALL
       SELECT 1 FROM group_join_request WHERE "userId" = $1 AND "chatId" <> ALL($3) LIMIT 1`,
      [userId, chatIds, askedIds],
    );
    if (late) {
      throw changedJustNow();
    }
    const photos = [user.avatarUrl];

    // A request nobody accepted goes away with its sender.
    const requests: { chatId: number; userId: number }[] = await manager.query(
      `SELECT o."chatId", o."userId" FROM chat_member o JOIN chat c ON c.id = o."chatId"
        WHERE c.kind = 'direct' AND c.id = ANY($1) AND o."userId" <> $2 AND o.status = 'request'`,
      [chatIds, userId],
    );
    // So do chats that only they, or only deleted accounts, are left in.
    const empty: { id: number }[] = await manager.query(
      `SELECT c.id FROM chat c WHERE c.id = ANY($1) AND NOT EXISTS (
          SELECT 1 FROM chat_member o JOIN "user" u ON u."Id" = o."userId"
           WHERE o."chatId" = c.id AND o."userId" <> $2 AND u."deletedAt" IS NULL)`,
      [chatIds, userId],
    );
    const removed = [
      ...requests.map((r) => r.chatId),
      ...empty.map((c) => c.id),
    ];
    photos.push(...(await this.removeChats(manager, removed)));

    // "Maya added Sam" keeps names for people who have gone; this one shouldn't be kept.
    await manager.query(
      `UPDATE message SET body = jsonb_set(body::jsonb, ARRAY['names', $2::text], to_jsonb($3::text))::text
        WHERE "chatId" = ANY($1) AND kind = 'system'
          AND CASE WHEN body LIKE '{%' THEN body::jsonb -> 'names' ->> $2::text END IS NOT NULL`,
      [chatIds, `${userId}`, DELETED_NAME],
    );
    // Direct chats keep them as the other side; groups only had them as a former member.
    await manager.query(
      `DELETE FROM chat_member m USING chat c
        WHERE c.id = m."chatId" AND m."userId" = $1 AND c.kind <> 'direct'`,
      [userId],
    );
    // What stays of those memberships says nothing about them: no pins, mutes or read positions.
    await manager.query(
      `UPDATE chat_member SET status = 'active', "pinnedAt" = NULL, "pinOrder" = NULL,
              "archivedAt" = NULL, "mutedUntil" = NULL, "hiddenAt" = NULL, "activityAt" = NULL, "markedUnread" = false
        WHERE "userId" = $1`,
      [userId],
    );

    await manager.query('DELETE FROM group_join_request WHERE "userId" = $1', [
      userId,
    ]);
    // The link belongs to the group and keeps working; who made it is forgotten.
    await manager.query(
      'UPDATE group_invite SET "createdById" = NULL WHERE "createdById" = $1',
      [userId],
    );
    await this.removeReports(manager, userId);
    const entries = await this.removeReactions(manager, userId);

    const sessions: { id: string }[] = await manager.query(
      'SELECT id FROM session WHERE "userId" = $1',
      [userId],
    );
    await manager.query(
      `DELETE FROM pending_signup p USING user_identity i
        WHERE i."userId" = $1 AND p.issuer = i.issuer AND p.subject = i.subject`,
      [userId],
    );
    // Devices take their key packages and waiting welcomes with them, and sessions their push
    // subscriptions and device tokens. Devices first: that's the order registering one locks in.
    for (const table of [
      'device',
      'session',
      'user_identity',
      'user_settings',
      'user_update',
      'message_hidden',
      'saved_message',
      'watermark_log',
    ]) {
      await manager.query(`DELETE FROM ${table} WHERE "userId" = $1`, [userId]);
    }
    await manager.query(
      'DELETE FROM block WHERE "blockerId" = $1 OR "blockedId" = $1',
      [userId],
    );
    // Closed on every side, so nothing looks for their presence or tries to ring them.
    await manager.query(
      `INSERT INTO user_settings ("userId", "lastSeenVisibility", "photoVisibility", "callPolicy")
       VALUES ($1, 'nobody', 'nobody', 'nobody')`,
      [userId],
    );
    await manager.update(User, userId, {
      // Not a name anyone can choose (username.policy), so it can't collide.
      username: `deleted-${userId}`,
      usernameKey: null,
      displayName: null,
      bio: null,
      avatarUrl: null,
      email: null,
      password: null,
      lastSeenAt: null,
      deletedAt: new Date(),
    });

    // The other person in each direct chat gets it again, with who it is now with.
    // Not if they removed it from their list, or it would come back.
    for (const { chatId, userId: to } of requests) {
      entries.push({
        userId: to,
        payload: { type: 'chat.removed', data: { chatId } },
      });
    }
    const partners: { chatId: number; userId: number }[] = await manager.query(
      `SELECT o."chatId", o."userId" FROM chat_member o JOIN chat_member m ON m."chatId" = o."chatId"
        WHERE m."userId" = $1 AND o."userId" <> $1 AND o."hiddenAt" IS NULL`,
      [userId],
    );
    for (const partner of partners) {
      entries.push(
        ...(await this.chats.announceNew(manager, partner.chatId, [
          partner.userId,
        ])),
      );
    }
    // Admins see how many people wait to join; that number went down.
    const admins: { chatId: number; ids: number[] }[] = await manager.query(
      `SELECT m."chatId", array_agg(m."userId") AS ids
         FROM chat_member m JOIN chat c ON c.id = m."chatId"
        WHERE m."chatId" = ANY($1) AND m.status = 'active' AND m.role <> 'member'
          AND c."deletedAt" IS NULL GROUP BY m."chatId"`,
      [askedIds],
    );
    for (const { chatId, ids } of admins) {
      entries.push(...(await this.chats.announceNew(manager, chatId, ids)));
    }
    return {
      updates: await this.updates.append(manager, entries),
      sessionIds: sessions.map((s) => s.id),
      photos,
      left: toPublicUser(await manager.findOneByOrFail(User, { Id: userId })),
    };
  }

  /**
   * Reports about them go. Ones they made stay for the moderators, without their name, and so do
   * reports of a group with their messages in it.
   */
  private async removeReports(manager: EntityManager, userId: number) {
    await manager.query('DELETE FROM moderator WHERE "userId" = $1', [userId]);
    await manager.query('DELETE FROM report WHERE "personId" = $1', [userId]);
    for (const column of ['reporterId', 'closedById']) {
      await manager.query(
        `UPDATE report SET "${column}" = NULL WHERE "${column}" = $1`,
        [userId],
      );
    }
    await manager.query(
      `UPDATE report SET messages = (
          SELECT jsonb_agg(CASE WHEN m -> 'sender' -> 'id' = to_jsonb($1::int)
                   THEN m || '{"sender": {"id": null, "username": null}}' ELSE m END ORDER BY n)
            FROM jsonb_array_elements(messages) WITH ORDINALITY AS a (m, n))
        WHERE messages @> jsonb_build_array(jsonb_build_object('sender', jsonb_build_object('id', $1::int)))`,
      [userId],
    );
  }

  /** Takes back every reaction, and returns the updates for people who may have seen them. */
  private async removeReactions(
    manager: EntityManager,
    userId: number,
  ): Promise<Entry[]> {
    const seen: { messageId: number; chatId: number; userId: number }[] =
      await manager.query(
        `SELECT r."messageId", m."chatId", o."userId"
           FROM message_reaction r JOIN message m ON m.id = r."messageId"
           JOIN chat_member o ON o."chatId" = m."chatId" AND o.status IN ('active', 'request')
            AND m.id > o."joinedAfterMessageId" AND m.id > o."clearedBeforeMessageId"
          WHERE r."userId" = $1 AND o."userId" <> $1 AND NOT r.private
          ORDER BY m.id DESC LIMIT ${MAX_REACTION_UPDATES}`,
        [userId],
      );
    await manager.delete(MessageReaction, { userId });
    const left = new Map<number, MessageReaction[]>();
    for (const row of await manager.find(MessageReaction, {
      where: { messageId: In([...new Set(seen.map((s) => s.messageId))]) },
      order: { createdAt: 'ASC', userId: 'ASC' },
    })) {
      left.set(row.messageId, [...(left.get(row.messageId) ?? []), row]);
    }
    return seen.map(({ messageId, chatId, userId: viewer }) => ({
      userId: viewer,
      payload: {
        type: 'message.reactions',
        data: {
          chatId,
          messageId,
          reactions: reactionsOf(left.get(messageId) ?? [], viewer),
        },
      },
    }));
  }

  /** Deletes chats with their messages, members and calls. Returns their photos, to delete too. */
  private async removeChats(manager: EntityManager, ids: number[]) {
    await manager.query(
      `DELETE FROM message_hidden h USING message m
        WHERE m.id = h."messageId" AND m."chatId" = ANY($1)`,
      [ids],
    );
    await manager.query('DELETE FROM watermark_log WHERE "chatId" = ANY($1)', [
      ids,
    ]);
    const chats: { avatarUrl: string | null }[] = await manager.query(
      'SELECT "avatarUrl" FROM chat WHERE id = ANY($1)',
      [ids],
    );
    await manager.query('DELETE FROM chat WHERE id = ANY($1)', [ids]);
    return chats.map((c) => c.avatarUrl);
  }
}
