import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { MessageDto } from 'src/chat/chat.types';
import { ACTIVITY } from 'src/chat/chats.service';
import { PushSubscription } from './push-subscription.entity';
import {
  inQuietHours,
  isClockTime,
  isTimeZone,
  QuietHours,
} from './quiet-hours';

/** Your notification settings (product-spec.md §6.2). Each device keeps its own on/off switch. */
export interface NotificationSettings extends QuietHours {
  notifyPreviews: boolean;
  notifySounds: boolean;
  /** In groups: every message, or only replies to you (and @mentions, once they exist). */
  groupNotifyMode: 'all' | 'mentions';
  mentionsBreakMute: boolean;
  /** Do not disturb until this time; null when off. */
  dndUntil: Date | null;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  notifyPreviews: true,
  notifySounds: true,
  groupNotifyMode: 'all',
  mentionsBreakMute: true,
  dndUntil: null,
  quietHours: false,
  quietStart: '22:00',
  quietEnd: '07:00',
  quietZone: null,
};

/** Do not disturb, by hand or by schedule: nothing may ring or notify now. */
export const mayDisturb = (
  settings: QuietHours & { dndUntil: Date | null },
  now = new Date(),
) =>
  !(settings.dndUntil && settings.dndUntil > now) &&
  !inQuietHours(settings, now);

/**
 * What one person is told about one new message, on every device that needs telling. With
 * previews off, `title` and `body` are null and devices say "New message".
 */
export interface Notice {
  userId: number;
  chatId: number;
  messageId: number;
  title: string | null;
  body: string | null;
  /** An encrypted message, with previews on: only the phone can make the preview. */
  encrypted?: true;
  sound: boolean;
}

const PREVIEW_LENGTH = 120;

export class NotificationRuleError extends Error {}

interface RecipientRow extends QuietHours {
  userId: number;
  mutedUntil: Date | null;
  archivedAt: Date | null;
  kind: 'self' | 'direct' | 'group';
  title: string | null;
  notifyPreviews: boolean;
  notifySounds: boolean;
  groupNotifyMode: 'all' | 'mentions';
  mentionsBreakMute: boolean;
  dndUntil: Date | null;
}

@Injectable()
export class NotificationsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async settings(userId: number): Promise<NotificationSettings> {
    const [row]: NotificationSettings[] = await this.dataSource.query(
      `SELECT "notifyPreviews", "notifySounds", "groupNotifyMode", "mentionsBreakMute", "dndUntil",
              "quietHours", "quietStart", "quietEnd", "quietZone"
         FROM user_settings WHERE "userId" = $1`,
      [userId],
    );
    return row ?? { ...DEFAULT_NOTIFICATION_SETTINGS };
  }

  /** Changes some of the settings. Unknown or malformed values are refused, not ignored. */
  async update(
    userId: number,
    change: Record<string, unknown>,
  ): Promise<NotificationSettings> {
    const next = { ...(await this.settings(userId)) };
    const flag = (
      key:
        'notifyPreviews' | 'notifySounds' | 'mentionsBreakMute' | 'quietHours',
    ) => {
      if (change[key] === undefined) {
        return;
      }
      if (typeof change[key] !== 'boolean') {
        throw new NotificationRuleError(
          'Say whether that setting is on or off.',
        );
      }
      next[key] = change[key];
    };
    flag('notifyPreviews');
    flag('notifySounds');
    flag('mentionsBreakMute');
    flag('quietHours');
    if (change.groupNotifyMode !== undefined) {
      if (
        change.groupNotifyMode !== 'all' &&
        change.groupNotifyMode !== 'mentions'
      ) {
        throw new NotificationRuleError(
          'Choose all messages, or only mentions and replies.',
        );
      }
      next.groupNotifyMode = change.groupNotifyMode;
    }
    if (change.dndUntil !== undefined) {
      next.dndUntil = dndUntil(change.dndUntil);
    }
    changeQuietHours(next, change);
    await this.dataSource.query(
      `INSERT INTO user_settings ("userId", "notifyPreviews", "notifySounds", "groupNotifyMode", "mentionsBreakMute", "dndUntil",
                                  "quietHours", "quietStart", "quietEnd", "quietZone")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT ("userId") DO UPDATE SET
         "notifyPreviews" = EXCLUDED."notifyPreviews", "notifySounds" = EXCLUDED."notifySounds",
         "groupNotifyMode" = EXCLUDED."groupNotifyMode", "mentionsBreakMute" = EXCLUDED."mentionsBreakMute",
         "dndUntil" = EXCLUDED."dndUntil", "quietHours" = EXCLUDED."quietHours",
         "quietStart" = EXCLUDED."quietStart", "quietEnd" = EXCLUDED."quietEnd",
         "quietZone" = EXCLUDED."quietZone"`,
      [
        userId,
        next.notifyPreviews,
        next.notifySounds,
        next.groupNotifyMode,
        next.mentionsBreakMute,
        next.dndUntil,
        next.quietHours,
        next.quietStart,
        next.quietEnd,
        next.quietZone,
      ],
    );
    return next;
  }

  /**
   * Who to tell about a new message (product-spec.md §6.1). Never the sender (also not on their
   * other devices), and nobody in do-not-disturb, quiet hours or with the chat in requests. Muted and archived
   * chats, and groups set to mentions only, stay quiet unless the message replies to you and
   * mentions break through mute.
   */
  async noticesFor(message: MessageDto): Promise<Notice[]> {
    if (message.kind !== 'text' || !message.sender) {
      return [];
    }
    const rows: RecipientRow[] = await this.dataSource.query(
      `SELECT m."userId", m."mutedUntil", m."archivedAt", c.kind, c.title,
              COALESCE(s."notifyPreviews", true) AS "notifyPreviews",
              COALESCE(s."notifySounds", true) AS "notifySounds",
              COALESCE(s."groupNotifyMode", 'all') AS "groupNotifyMode",
              COALESCE(s."mentionsBreakMute", true) AS "mentionsBreakMute",
              s."dndUntil", COALESCE(s."quietHours", false) AS "quietHours",
              s."quietStart", s."quietEnd", s."quietZone"
         FROM chat_member m
         JOIN chat c ON c.id = m."chatId"
         LEFT JOIN user_settings s ON s."userId" = m."userId"
        WHERE m."chatId" = $1 AND m.status = 'active' AND m."userId" <> $2
          AND NOT EXISTS (SELECT 1 FROM block b WHERE b."blockerId" = m."userId" AND b."blockedId" = $2)`,
      [message.chatId, message.sender.Id],
    );
    const time = new Date();
    const now = time.getTime();
    const sender = message.sender.displayName || message.sender.username;
    const preview = (message.text ?? '').slice(0, PREVIEW_LENGTH);
    const notices: Notice[] = [];
    for (const row of rows) {
      if (!mayDisturb(row, time)) {
        continue;
      }
      const repliesToYou = message.replyTo?.senderId === row.userId;
      const breaksThrough = repliesToYou && row.mentionsBreakMute;
      const quiet =
        (row.mutedUntil !== null && row.mutedUntil.getTime() > now) ||
        row.archivedAt !== null ||
        (row.kind === 'group' &&
          row.groupNotifyMode === 'mentions' &&
          !repliesToYou);
      if (quiet && !breaksThrough) {
        continue;
      }
      const group = row.kind === 'group';
      notices.push({
        userId: row.userId,
        chatId: message.chatId,
        messageId: message.id,
        title: row.notifyPreviews ? (group ? row.title : sender) : null,
        ...(row.notifyPreviews && message.ciphertext && { encrypted: true }),
        body:
          row.notifyPreviews && !message.ciphertext
            ? group
              ? `${sender}: ${preview}`
              : preview
            : null,
        sound: row.notifySounds,
      });
    }
    return notices;
  }

  // ---- Push subscriptions ----------------------------------------------------------------------

  /** Saves this browser's subscription. The same endpoint moves to the newest session. */
  async subscribe(
    userId: number,
    sessionId: string,
    input: unknown,
  ): Promise<void> {
    const subscription = parseSubscription(input);
    await this.dataSource.query(
      `INSERT INTO push_subscription ("userId", "sessionId", endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET
         "userId" = EXCLUDED."userId", "sessionId" = EXCLUDED."sessionId",
         p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [
        userId,
        sessionId,
        subscription.endpoint,
        subscription.p256dh,
        subscription.auth,
      ],
    );
  }

  async unsubscribe(userId: number, endpoint: unknown): Promise<void> {
    if (typeof endpoint !== 'string') {
      throw new NotificationRuleError('Say which subscription to remove.');
    }
    await this.dataSource.query(
      `DELETE FROM push_subscription WHERE "userId" = $1 AND endpoint = $2`,
      [userId, endpoint],
    );
  }

  /** The subscriptions of these people, except in sessions that have a tab open. */
  async subscriptionsFor(
    userIds: number[],
    openSessionIds: string[],
  ): Promise<PushSubscription[]> {
    if (userIds.length === 0) {
      return [];
    }
    return this.dataSource.query(
      `SELECT * FROM push_subscription
        WHERE "userId" = ANY($1) AND NOT ("sessionId" = ANY($2::uuid[]))`,
      [userIds, openSessionIds],
    );
  }

  /**
   * Everyone's unread total for the app badge, counted as the web app does: the main list, without
   * muted chats and requests.
   */
  async unreadTotals(userIds: number[]): Promise<Map<number, number>> {
    const rows: { userId: number; count: string }[] =
      await this.dataSource.query(
        `SELECT m."userId", COUNT(*) AS count
           FROM chat_member m
           JOIN chat c ON c.id = m."chatId"
           JOIN message msg ON msg."chatId" = m."chatId"
            AND msg.id > GREATEST(m."lastReadMessageId", m."clearedBeforeMessageId")
          WHERE m."userId" = ANY($1) AND m.status = 'active' AND c."deletedAt" IS NULL
            AND m."archivedAt" IS NULL
            AND (m."mutedUntil" IS NULL OR m."mutedUntil" <= now())
            AND (m."hiddenAt" IS NULL OR ${ACTIVITY} > m."hiddenAt")
            AND msg."senderId" IS NOT NULL AND msg."senderId" <> m."userId"
            AND msg."deletedForAllAt" IS NULL
            AND NOT EXISTS (SELECT 1 FROM message_hidden h
                             WHERE h."messageId" = msg.id AND h."userId" = m."userId")
          GROUP BY m."userId"`,
        [userIds],
      );
    return new Map(rows.map((row) => [row.userId, Number(row.count)]));
  }

  // ---- Android devices -------------------------------------------------------------------------

  /** Saves a device's token. A token already known moves to the newest session. */
  async addDevice(
    userId: number,
    sessionId: string,
    token: unknown,
  ): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO device_token ("userId", "sessionId", token) VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE SET
         "userId" = EXCLUDED."userId", "sessionId" = EXCLUDED."sessionId"`,
      [userId, sessionId, parseToken(token)],
    );
  }

  async removeDevice(userId: number, token: unknown): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM device_token WHERE "userId" = $1 AND token = $2`,
      [userId, parseToken(token)],
    );
  }

  /** The devices of these people, except in sessions that are connected right now. */
  async devicesFor(
    userIds: number[],
    openSessionIds: string[],
  ): Promise<{ userId: number; token: string }[]> {
    if (userIds.length === 0) {
      return [];
    }
    return this.dataSource.query(
      `SELECT "userId", token FROM device_token
        WHERE "userId" = ANY($1) AND NOT ("sessionId" = ANY($2::uuid[]))`,
      [userIds, openSessionIds],
    );
  }

  /** FCM no longer knows the token. */
  async forgetDevice(token: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM device_token WHERE token = $1`, [
      token,
    ]);
  }

  /** The push service says the subscription is gone (404 or 410). */
  async forget(endpoint: string): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM push_subscription WHERE endpoint = $1`,
      [endpoint],
    );
  }
}

/** Applies a change to the quiet hours; the switch itself is a flag like the others. */
function changeQuietHours(next: QuietHours, change: Record<string, unknown>) {
  for (const key of ['quietStart', 'quietEnd'] as const) {
    const time = change[key];
    if (time === undefined) {
      continue;
    }
    if (!isClockTime(time)) {
      throw new NotificationRuleError('Choose a time for quiet hours.');
    }
    next[key] = time;
  }
  if (next.quietStart === next.quietEnd) {
    throw new NotificationRuleError(
      'Quiet hours need different start and end times.',
    );
  }
  if (change.quietZone !== undefined) {
    if (!isTimeZone(change.quietZone)) {
      throw new NotificationRuleError("Huginn doesn't know that time zone.");
    }
    next.quietZone = change.quietZone;
  }
  if (next.quietHours && !next.quietZone) {
    throw new NotificationRuleError('Quiet hours need your time zone.');
  }
}

function dndUntil(value: unknown): Date | null {
  if (value === null) {
    return null;
  }
  const until = typeof value === 'string' ? new Date(value) : null;
  if (!until || Number.isNaN(until.getTime())) {
    throw new NotificationRuleError('Choose when do not disturb ends.');
  }
  return until.getTime() > Date.now() ? until : null;
}

/** An FCM token is opaque; only its shape is checked. */
function parseToken(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w:.-]{20,4096}$/.test(value)) {
    throw new NotificationRuleError("That isn't a device token.");
  }
  return value;
}

function parseSubscription(input: unknown) {
  const value = input as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  } | null;
  const endpoint = value?.endpoint;
  const p256dh = value?.keys?.p256dh;
  const auth = value?.keys?.auth;
  const base64url = /^[A-Za-z0-9_-]+={0,2}$/;
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > 2048 ||
    !isPushService(endpoint) ||
    typeof p256dh !== 'string' ||
    p256dh.length > 200 ||
    !base64url.test(p256dh) ||
    typeof auth !== 'string' ||
    auth.length > 100 ||
    !base64url.test(auth)
  ) {
    throw new NotificationRuleError("That isn't a push subscription.");
  }
  return { endpoint, p256dh, auth };
}

/**
 * The push services of the browsers Huginn supports. Any other endpoint is refused, so nobody can
 * make Huginn's server send requests to an address of their choosing. PUSH_SERVICE_HOSTS
 * (comma-separated host suffixes) replaces the list, e.g. for a test push service.
 */
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge (Chromium), Opera, Samsung Internet
  'push.services.mozilla.com', // Firefox
  'push.apple.com', // Safari
  'notify.windows.com', // older Edge
];

export function isPushService(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const hosts =
    process.env.PUSH_SERVICE_HOSTS?.split(',')
      .map((h) => h.trim())
      .filter(Boolean) ?? PUSH_SERVICE_HOSTS;
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    hosts.some(
      (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
    )
  );
}
