import { Injectable, NotFoundException } from '@nestjs/common';
import { readFile } from 'fs/promises';
import { basename, extname, join } from 'path';
import { DataSource } from 'typeorm';
import { ChatsService } from 'src/chat/chats.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { AVATAR_DIR } from 'src/user/controller/user.controller';
import { User } from 'src/user/entities/user.entity';
import { DELETED_NAME } from 'src/user/entities/user.interface';

/** Raised when the file's layout changes in a way a reader would notice. */
const FORMAT = 1;
/** Messages read at a time, so a long history never sits in memory whole. */
const PAGE = 1000;

const NOTES = [
  'Messages are the ones you can see in Huginn: not those you cleared or deleted for yourself, nor what a group said before you joined or after you left.',
  'Messages in encrypted chats are marked "encrypted" and have no text: only your devices can read them, not the server that made this file.',
  'Reports are the ones you sent. If someone reports you, you are not told, here or in the app.',
  'Drafts and downloaded copies are kept on your devices only, so they are not in this file.',
  'Your password (stored only as a hash), session tokens and push addresses are left out, because they could be used to act as you.',
];

interface ChatRow {
  id: number;
  kind: 'self' | 'direct' | 'group';
  title: string | null;
  description: string | null;
  createdAt: Date;
  status: string;
  role: string;
  joinedAt: Date;
  leftAt: Date | null;
  pinnedAt: Date | null;
  archivedAt: Date | null;
  mutedUntil: Date | null;
  floor: number;
  ceiling: number | null;
}

interface MessageRow {
  id: number;
  createdAt: Date;
  editedAt: Date | null;
  deletedForAllAt: Date | null;
  kind: string;
  body: string | null;
  encrypted: boolean;
  replyToMessageId: number | null;
  senderId: number | null;
  username: string | null;
  displayName: string | null;
  gone: boolean;
  reaction: string | null;
  savedAt: Date | null;
}

/** "Export my data" (product-spec.md §7.1): one JSON document, produced a piece at a time. */
@Injectable()
export class ExportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    private readonly notifications: NotificationsService,
  ) {}

  async *write(userId: number): AsyncGenerator<string> {
    yield `{\n"about": ${json({
      service: 'Huginn',
      format: FORMAT,
      exportedAt: new Date(),
      notes: NOTES,
    })}`;
    yield `,\n"profile": ${json(await this.profile(userId))}`;
    yield `,\n"signIn": ${json(await this.signIn(userId))}`;
    yield `,\n"devices": ${json(await this.devices(userId))}`;
    yield `,\n"settings": ${json({
      readReceipts: await this.chats.readReceipts(userId),
      ...(await this.chats.chatFlags(userId)),
      ...(await this.privacy(userId)),
      ...(await this.notifications.settings(userId)),
    })}`;
    yield `,\n"blockedPeople": ${json(await this.blocked(userId))}`;
    yield `,\n"joinRequests": ${json(await this.joinRequests(userId))}`;
    yield `,\n"inviteLinks": ${json(await this.inviteLinks(userId))}`;
    yield `,\n"reports": ${json(await this.reports(userId))}`;
    yield `,\n"calls": ${json(await this.calls(userId))}`;
    yield ',\n"chats": [';
    let first = true;
    for (const chat of await this.chatRows(userId)) {
      yield first ? '\n' : ',\n';
      first = false;
      yield* this.chat(userId, chat);
    }
    yield '\n]\n}\n';
  }

  private async profile(userId: number) {
    const user = await this.dataSource.manager.findOne(User, {
      where: { Id: userId },
      select: {
        Id: true,
        username: true,
        displayName: true,
        bio: true,
        email: true,
        avatarUrl: true,
        created_at: true,
        lastSeenAt: true,
      },
    });
    const [{ moderator }]: { moderator: boolean }[] =
      await this.dataSource.query(
        'SELECT EXISTS (SELECT 1 FROM moderator WHERE "userId" = $1) AS moderator',
        [userId],
      );
    if (!user) {
      throw new NotFoundException('That account could not be found.');
    }
    return {
      id: user.Id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      email: user.email,
      joinedAt: user.created_at,
      lastSeenAt: user.lastSeenAt,
      moderator,
      photo: await photoOf(user.avatarUrl),
    };
  }

  private async signIn(userId: number) {
    const [{ password }]: { password: boolean }[] = await this.dataSource.query(
      'SELECT password IS NOT NULL AS password FROM "user" WHERE "Id" = $1',
      [userId],
    );
    return {
      password,
      linkedAccounts: await this.dataSource.query<unknown[]>(
        `SELECT issuer, subject, email, "createdAt" AS "linkedAt"
           FROM user_identity WHERE "userId" = $1 ORDER BY "createdAt"`,
        [userId],
      ),
    };
  }

  private devices(userId: number): Promise<unknown[]> {
    return this.dataSource.query(
      `SELECT s."userAgent" AS device, s.provider AS "signedInWith", s."createdAt" AS "signedInAt",
              s."lastUsedAt", s."expiresAt",
              (EXISTS (SELECT 1 FROM push_subscription p WHERE p."sessionId" = s.id)
                OR EXISTS (SELECT 1 FROM device_token d WHERE d."sessionId" = s.id)) AS "getsNotifications",
              EXISTS (SELECT 1 FROM device k WHERE k."sessionId" = s.id) AS "hasEncryptionKeys"
         FROM session s WHERE s."userId" = $1 ORDER BY s."createdAt"`,
      [userId],
    );
  }

  private async privacy(userId: number) {
    const { lastSeenVisibility, photoVisibility, groupAddPolicy, callPolicy } =
      (await this.chats.privacyOf([userId])).get(userId);
    return { lastSeenVisibility, photoVisibility, groupAddPolicy, callPolicy };
  }

  private async blocked(userId: number) {
    const rows: (PersonRow & { createdAt: Date })[] =
      await this.dataSource.query(
        `SELECT u."Id" AS id, u.username, u."displayName", u."deletedAt" IS NOT NULL AS gone, b."createdAt"
           FROM block b JOIN "user" u ON u."Id" = b."blockedId"
          WHERE b."blockerId" = $1 ORDER BY b."createdAt"`,
        [userId],
      );
    return rows.map((row) => ({ ...person(row), blockedAt: row.createdAt }));
  }

  /** Groups you asked to join with an invite link, and aren't in yet. */
  private joinRequests(userId: number): Promise<unknown[]> {
    return this.dataSource.query(
      `SELECT c.title AS "group", r."createdAt" AS "askedAt", r."declinedAt"
         FROM group_join_request r JOIN chat c ON c.id = r."chatId"
        WHERE r."userId" = $1 AND c."deletedAt" IS NULL ORDER BY r."createdAt"`,
      [userId],
    );
  }

  /** Invite links you made. Without the link itself: it would let anyone with the file join. */
  private inviteLinks(userId: number): Promise<unknown[]> {
    return this.dataSource.query(
      `SELECT "chatId", "createdAt", "expiresAt", "revokedAt", "needsApproval"
         FROM group_invite WHERE "createdById" = $1 ORDER BY id`,
      [userId],
    );
  }

  /** Reports you sent to the moderators. */
  private async reports(userId: number) {
    const rows: (PersonRow & {
      group: string | null;
      reason: string;
      note: string | null;
      messages: { id: number; sentAt: string; text: string }[];
      sentAt: Date;
    })[] = await this.dataSource.query(
      `SELECT r.reason, r.note, r.messages, r."createdAt" AS "sentAt", c.title AS "group",
              u."Id" AS id, u.username, u."displayName", u."deletedAt" IS NOT NULL AS gone
         FROM report r LEFT JOIN "user" u ON u."Id" = r."personId"
         LEFT JOIN chat c ON c.id = r."groupId"
        WHERE r."reporterId" = $1 ORDER BY r.id`,
      [userId],
    );
    return rows.map((row) => ({
      about: row.id === null ? null : person(row),
      group: row.group,
      reason: row.reason,
      details: row.note,
      messages: row.messages.map(({ id, sentAt, text }) => ({
        id,
        sentAt,
        text,
      })),
      sentAt: row.sentAt,
    }));
  }

  private async calls(userId: number) {
    const rows: (PersonRow & {
      chatId: number;
      callerId: number;
      reason: string | null;
      startedAt: Date;
      answeredAt: Date | null;
      endedAt: Date | null;
    })[] = await this.dataSource.query(
      `SELECT c."chatId", c."callerId", c.reason, c."startedAt", c."answeredAt", c."endedAt",
              u."Id" AS id, u.username, u."displayName", u."deletedAt" IS NOT NULL AS gone
         FROM call c
         JOIN "user" u ON u."Id" = CASE WHEN c."callerId" = $1 THEN c."calleeId" ELSE c."callerId" END
        WHERE c."callerId" = $1 OR c."calleeId" = $1 ORDER BY c.id`,
      [userId],
    );
    return rows.map((row) => ({
      chatId: row.chatId,
      with: person(row),
      youCalled: row.callerId === userId,
      outcome: row.reason,
      startedAt: row.startedAt,
      answeredAt: row.answeredAt,
      endedAt: row.endedAt,
    }));
  }

  /** The chats you're in or were in, as far back and forward as you may read them. */
  private chatRows(userId: number): Promise<ChatRow[]> {
    return this.dataSource.query(
      `SELECT c.id, c.kind, c.title, c.description, c."createdAt", m.status, m.role, m."joinedAt",
              m."leftAt", m."pinnedAt", m."archivedAt", m."mutedUntil",
              GREATEST(m."joinedAfterMessageId", m."clearedBeforeMessageId") AS floor,
              m."leftAfterMessageId" AS ceiling
         FROM chat_member m JOIN chat c ON c.id = m."chatId"
        WHERE m."userId" = $1 AND c."deletedAt" IS NULL ORDER BY c.id`,
      [userId],
    );
  }

  private async *chat(userId: number, chat: ChatRow): AsyncGenerator<string> {
    const inIt = chat.status === 'active' || chat.status === 'request';
    // As in the app, someone who left a group doesn't see who is in it now.
    const members: (PersonRow & { role: string })[] = inIt
      ? await this.dataSource.query(
          `SELECT u."Id" AS id, u.username, u."displayName", u."deletedAt" IS NOT NULL AS gone, m.role
             FROM chat_member m JOIN "user" u ON u."Id" = m."userId"
            WHERE m."chatId" = $1 AND m.status IN ('active', 'request') ORDER BY m."joinedAt", u."Id"`,
          [chat.id],
        )
      : [];
    const head = json({
      id: chat.id,
      kind: chat.kind,
      title: chat.title,
      description: inIt ? chat.description : null,
      createdAt: chat.createdAt,
      yourRole: chat.role,
      yourStatus: chat.status,
      joinedAt: chat.joinedAt,
      leftAt: chat.leftAt,
      pinned: !!chat.pinnedAt,
      archived: !!chat.archivedAt,
      mutedUntil: chat.mutedUntil,
      members: members.map((m) => ({ ...person(m), role: m.role })),
    });
    // Left open, for the messages to follow.
    yield `${head.slice(0, -1)},"messages":[`;
    let after = chat.floor;
    let first = true;
    for (;;) {
      const rows = await this.messages(userId, chat, after);
      if (rows.length > 0) {
        yield (first ? '\n' : ',\n') + rows.map(message).join(',\n');
        first = false;
        after = rows.at(-1).id;
      }
      if (rows.length < PAGE) {
        break;
      }
    }
    yield ']}';
  }

  private messages(
    userId: number,
    chat: ChatRow,
    after: number,
  ): Promise<MessageRow[]> {
    return this.dataSource.query(
      `SELECT m.id, m."createdAt", m."editedAt", m."deletedForAllAt", m.kind, m.body,
              m.ciphertext IS NOT NULL AS encrypted,
              m."replyToMessageId", m."senderId", u.username, u."displayName",
              u."deletedAt" IS NOT NULL AS gone, r.emoji AS reaction,
              kept."savedAt"
         FROM message m LEFT JOIN "user" u ON u."Id" = m."senderId"
         LEFT JOIN message_reaction r ON r."messageId" = m.id AND r."userId" = $4
         LEFT JOIN saved_message kept ON kept."messageId" = m.id AND kept."userId" = $4
        WHERE m."chatId" = $1 AND m.id > $2 AND ($3::int IS NULL OR m.id <= $3)
          AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h."messageId" = m.id AND h."userId" = $4)
        ORDER BY m.id LIMIT ${PAGE}`,
      [chat.id, after, chat.ceiling, userId],
    );
  }
}

interface PersonRow {
  id: number;
  username: string;
  displayName: string | null;
  gone: boolean;
}

/** Other people as you see them in the app: names only. */
const person = (row: PersonRow) =>
  row.gone
    ? { id: row.id, name: DELETED_NAME }
    : { id: row.id, username: row.username, displayName: row.displayName };

function message(row: MessageRow): string {
  const system = row.kind === 'system';
  return json({
    id: row.id,
    sentAt: row.createdAt,
    from:
      row.senderId === null
        ? null
        : person({
            id: row.senderId,
            username: row.username,
            displayName: row.displayName,
            gone: row.gone,
          }),
    ...(row.deletedForAllAt
      ? { deletedAt: row.deletedForAllAt }
      : system
        ? { event: parsed(row.body) }
        : row.encrypted
          ? { encrypted: true }
          : { text: row.body }),
    ...(row.editedAt && { editedAt: row.editedAt }),
    ...(row.replyToMessageId && { replyTo: row.replyToMessageId }),
    ...(row.reaction && !row.deletedForAllAt && { yourReaction: row.reaction }),
    ...(row.savedAt && !row.deletedForAllAt && { savedAt: row.savedAt }),
  });
}

function parsed(body: string | null): unknown {
  try {
    return JSON.parse(body ?? 'null');
  } catch {
    return body;
  }
}

const json = (value: unknown) => JSON.stringify(value);

/** The photo itself, so the file still has it when the account is gone. */
async function photoOf(url: string | null): Promise<string | null> {
  if (!url) {
    return null;
  }
  const name = basename(url);
  const type = extname(name).slice(1).replace('jpg', 'jpeg');
  try {
    const bytes = await readFile(join(AVATAR_DIR, name));
    return `data:image/${type};base64,${bytes.toString('base64')}`;
  } catch {
    return null; // the file is missing; the rest of the export still counts
  }
}
