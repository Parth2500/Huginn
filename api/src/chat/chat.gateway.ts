import { Inject, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Subscription } from 'rxjs';
import { Server, Socket } from 'socket.io';
import {
  appOrigins,
  isForeignOrigin,
  readSessionToken,
} from 'src/auth/session-cookie';
import { SessionsService } from 'src/auth/sessions.service';
import { RateLimitError, RateLimiter } from 'src/rate-limits/rate-limiter';
import {
  IPublicUser,
  IUser,
  toPublicUser,
} from 'src/user/entities/user.interface';
import {
  AccountDeleted,
  UserEventsService,
} from 'src/user/services/user-events.service';
import {
  IUserService,
  UserToken,
} from 'src/user/services/iservices/user.service.interface';
import {
  Ack,
  ChatFolder,
  MessageDto,
  ChatStateChange,
  MuteFor,
  PROTOCOL_VERSION,
} from './chat.types';
import { CallChange, CallsService } from './calls.service';
import { ChatPreferences, ChatRuleError, ChatsService } from './chats.service';
import { GroupChange, GroupsService } from './groups.service';
import { MessageContent, MessagesService } from './messages.service';
import {
  encryptionEnabled,
  MAX_HANDSHAKE_BYTES,
  MlsService,
} from './mls.service';
import { ReactionsService } from './reactions.service';
import { SavedMessagesService } from './saved-messages.service';
import {
  mayDisturb,
  Notice,
  NotificationRuleError,
  NotificationsService,
} from 'src/notifications/notifications.service';
import { PushSender } from 'src/notifications/push-sender';
import { DeviceSender } from 'src/notifications/device-sender';
import { MetricsService } from 'src/metrics/metrics.service';
import { relayFor } from './turn';
import { Addressed, UpdatesService } from './updates.service';

/** The messages a request is about. */
function messageIdsOf(ids: unknown): number[] {
  const messageIds = Array.isArray(ids)
    ? [...new Set(ids.map(Number))].filter(Number.isInteger)
    : [];
  if (messageIds.length === 0 || messageIds.length > 100) {
    throw new ChatRuleError('Choose between 1 and 100 messages.');
  }
  return messageIds;
}

/** Socket.IO room per user (all their tabs) and per open chat. */
const userChannel = (userId: number) => `user:${userId}`;
const chatChannel = (chatId: number) => `chat:${chatId}`;
/** Every socket signed in with one session, so signing out disconnects them all. */
const sessionChannel = (sessionId: string) => `session:${sessionId}`;
/** The connections of the phones a call is on: being online elsewhere doesn't keep it alive. */
const callChannel = (callId: number) => `call:${callId}`;
/** A WebRTC offer or candidate is a few KB; this keeps the relay from carrying anything else. */
const MAX_SIGNAL_LENGTH = 16_384;
/** Both phones gone from an active call for this long ends it. */
const CALL_GONE_MS = 30_000;
/** Sockets looking at one person's presence (`presence.watch`). */
const watchChannel = (userId: number) => `watch:${userId}`;
/**
 * Sockets that connected with `auth: { presence: 'watch' }`. They hear only about the people they
 * watch; the others (Android, for now) still hear about all their contacts.
 */
const WATCHERS = 'presence:watchers';
/** People one socket may watch: the largest group (256) and the rows around it. */
const MAX_WATCHED = 500;
/** All a quiet connection may ask: what it takes to fetch and decrypt. It never joins a live room. */
const QUIET_REQUESTS = new Set([
  'sync',
  'chats.list',
  'chat.get',
  'chat.delivered',
  'mls.group',
  'mls.commit',
  'mls.welcomes',
  'mls.joined',
]);
/** A person only counts as offline after this long without a connection (architecture §6.1). */
const PRESENCE_GRACE_MS = Number(process.env.PRESENCE_GRACE_MS ?? 60_000);

/**
 * Realtime protocol v1 (docs/huginn/architecture.md §4–5).
 *
 * - Requests are acknowledged: every handler returns `{ ok: true, ... }` or `{ ok: false, error }`.
 * - Durable changes reach each person as `update { seq, type, data }`, recorded in their update
 *   log first, so a device that was away catches up with `sync { sinceSeq }`.
 * - Typing and presence are ephemeral and never replayed.
 */
@WebSocketGateway({
  cors: { origin: appOrigins(), credentials: true },
  // A commit, a welcome and a group info at their largest, in base64; the default is 1 MB.
  maxHttpBufferSize: 4 * MAX_HANDSHAKE_BYTES + 64 * 1024,
})
export class ChatGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ChatGateway.name);
  /** The end of each queue that has work in it: see `inOrder`. */
  private readonly queues = new Map<string, Promise<unknown>>();
  /** Resolves once a new connection's session has been looked up: requests can come before that. */
  private readonly arrivals = new WeakMap<Socket, Promise<unknown>>();
  private subscriptions: Subscription[] = [];

  constructor(
    private readonly sessions: SessionsService,
    @Inject(UserToken) private readonly userService: IUserService,
    private readonly chats: ChatsService,
    private readonly messages: MessagesService,
    private readonly updates: UpdatesService,
    private readonly userEvents: UserEventsService,
    private readonly notifications: NotificationsService,
    private readonly push: PushSender,
    private readonly devices: DeviceSender,
    private readonly groups: GroupsService,
    private readonly calls: CallsService,
    private readonly reactions: ReactionsService,
    private readonly metrics: MetricsService,
    private readonly savedMessages: SavedMessagesService,
    private readonly mls: MlsService,
    private readonly limiter: RateLimiter,
  ) {}

  onModuleInit() {
    this.metrics.realtime = () => this.server;
    this.subscriptions.push(
      this.userEvents.profileUpdated.subscribe(
        (user) => void this.onProfileUpdated(user),
      ),
      this.userEvents.accountDeleted.subscribe(
        (gone) => void this.onAccountDeleted(gone),
      ),
      this.sessions.ended.subscribe((sessionId) => this.endSession(sessionId)),
      this.groups.changed.subscribe(
        (change) => void this.applyGroupChange(change),
      ),
      this.calls.changes.subscribe((change) => void this.onCallChange(change)),
    );
  }

  onModuleDestroy() {
    this.subscriptions.forEach((s) => s.unsubscribe());
  }

  /** People whose last connection just closed, and the timers that will mark them offline. */
  private readonly leaving = new Set<number>();
  private readonly offlineTimers = new Map<number, NodeJS.Timeout>();

  async handleConnection(socket: Socket) {
    // A phone that a push woke, to fetch what it has to decrypt for the notification. Nobody is
    // looking at it: it doesn't count as online, gets nothing live, and pushes keep coming.
    if (socket.handshake.auth?.mode === 'quiet') {
      socket.data.quiet = true;
      socket.use(([event, ...args], next) => {
        if (QUIET_REQUESTS.has(event)) {
          return next();
        }
        const ack: unknown = args.at(-1);
        if (typeof ack === 'function') {
          ack({
            ok: false,
            error: 'Not on a quiet connection.',
            code: 'failed',
          });
        }
      });
    }
    try {
      const headers = socket.handshake.headers;
      if (isForeignOrigin(headers)) {
        return this.reject(socket, 'it came from another site');
      }
      const lookup = this.sessions
        .resolve(readSessionToken(headers.cookie))
        .then((found) => {
          if (found) {
            socket.data.user = found.user;
            socket.data.sessionId = found.session.id;
          }
          return found;
        });
      this.arrivals.set(
        socket,
        lookup.catch(() => undefined),
      );
      const resolved = await lookup;
      if (!resolved) {
        return this.reject(socket, 'no valid session');
      }
      const { user, session } = resolved;
      await socket.join(sessionChannel(session.id));
      const hello = async () => ({
        protocol: PROTOCOL_VERSION,
        seq: await this.updates.currentSeq(user.Id),
        /** Whether new chats are encrypted when everyone in them has keys. */
        encryption: encryptionEnabled(),
      });
      if (socket.data.quiet) {
        socket.emit('hello', await hello());
        return;
      }
      const wasOnline = await this.isOnline(user.Id);
      const watches = socket.handshake.auth?.presence === 'watch';
      if (watches) {
        await socket.join(WATCHERS);
      }
      await socket.join(userChannel(user.Id));

      // Back within the grace period: nobody was told they left, so nobody is told they are back.
      const returned = this.leaving.delete(user.Id);
      clearTimeout(this.offlineTimers.get(user.Id));
      this.offlineTimers.delete(user.Id);
      const contacts = await this.chats.contactIds(user.Id);
      const audience = await this.chats.presenceAudience(user.Id, contacts);
      // Who may see you is who you may see (reciprocal), so the audience is also who you hear about.
      if (!watches) {
        socket.emit('onlineUsers', await this.onlineAmong(audience));
      }
      if (!wasOnline && !returned) {
        await this.tellPresence(audience, { userId: user.Id, online: true });
      }
      socket.emit('hello', await hello());
      // A phone woken by the ring's push connects after the ring began: tell it who is calling.
      const ringing = await this.calls.activeFor(user.Id);
      if (ringing?.state === 'ringing' && ringing.calleeId === user.Id) {
        const caller = await this.userService.findByIdPromise(ringing.callerId);
        socket.emit('call.incoming', {
          call: ringing,
          from: { id: caller.Id, name: caller.displayName || caller.username },
        });
      }
    } catch (error) {
      // Not the session's fault: drop the transport, so the client reconnects still signed in.
      this.logger.error(
        `Connecting socket ${socket.id} failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
      socket.conn.close();
    }
  }

  async handleDisconnect(socket: Socket) {
    const user = this.userOf(socket);
    if (socket.data.quiet) {
      return;
    }
    try {
      if (
        user &&
        !(await this.isOnline(user.Id)) &&
        !this.leaving.has(user.Id)
      ) {
        // Not offline yet: a reload or a network switch reconnects within the grace period.
        const left = new Date();
        this.leaving.add(user.Id);
        const timer = setTimeout(
          () => void this.goOffline(user.Id, left),
          PRESENCE_GRACE_MS,
        );
        timer.unref();
        this.offlineTimers.set(user.Id, timer);
      }
      if (user) {
        await this.watchCall(user.Id);
      }
    } catch (error) {
      // Shutting down closes the database before the last sockets; nobody is left to tell.
      this.logger.debug(
        `Presence on disconnect skipped: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  /** The grace period ended without a new connection: record last seen, tell who may know. */
  private async goOffline(userId: number, left: Date) {
    this.leaving.delete(userId);
    this.offlineTimers.delete(userId);
    try {
      if (await this.isOnline(userId)) {
        return;
      }
      await this.chats.recordLastSeen(userId, left);
      const audience = await this.chats.presenceAudience(userId);
      await this.tellPresence(audience, {
        userId,
        online: false,
        lastSeenAt: left,
      });
    } catch (error) {
      this.logger.debug(
        `Going offline skipped: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  /** Someone came or went: tells those of `audience` who are looking at them. */
  private async tellPresence(
    audience: number[],
    presence: { userId: number; online: boolean; lastSeenAt?: Date },
  ) {
    if (audience.length === 0) {
      return;
    }
    this.server
      .to(audience.map(userChannel))
      .except(WATCHERS)
      .emit('presence', presence);
    const may = new Set(audience);
    for (const socket of await this.server
      .in(watchChannel(presence.userId))
      .fetchSockets()) {
      if (may.has((socket.data?.user as IUser | undefined)?.Id)) {
        socket.emit('presence', presence);
      }
    }
  }

  /** Whether `viewer` may see `target`'s online status and last seen, and what it is. */
  private async presenceOf(viewerId: number, targetId: number) {
    const audience =
      viewerId === targetId
        ? []
        : await this.chats.presenceAudience(
            targetId,
            await this.chats.contactIds(targetId, [viewerId]),
          );
    if (audience.length === 0) {
      return {};
    }
    const online = (await this.onlineAmong([targetId])).length > 0;
    return {
      online,
      lastSeenAt: online ? null : await this.chats.lastSeenAt(targetId),
    };
  }

  @SubscribeMessage('presence.get')
  onPresenceGet(socket: Socket, request: { userId?: unknown }) {
    return this.handle(socket, async (user) =>
      this.presenceOf(user.Id, Number(request?.userId)),
    );
  }

  /**
   * Hear when these people come and go, until `presence.unwatch` or the connection ends. Returns
   * how they are now, leaving out anyone whose presence isn't shared. Watching them is still
   * remembered: after `presence.changed`, ask again.
   */
  @SubscribeMessage('presence.watch')
  onPresenceWatch(socket: Socket, request: { userIds?: unknown }) {
    return this.handle(socket, async (user) => {
      const ids = userIdsOf(request);
      const channels = new Set([...socket.rooms, ...ids.map(watchChannel)]);
      const watched = [...channels].filter((c) => c.startsWith('watch:'));
      if (watched.length > MAX_WATCHED) {
        throw new ChatRuleError(
          `You can watch up to ${MAX_WATCHED} people at once.`,
        );
      }
      await socket.join(ids.map(watchChannel));
      // Who may see you is who you may see.
      const audience = new Set(
        await this.chats.presenceAudience(
          user.Id,
          await this.chats.contactIds(user.Id, ids),
        ),
      );
      const shown = ids.filter((id) => audience.has(id));
      const lastSeen = await this.chats.lastSeenAmong(shown);
      const online = new Set(await this.onlineAmong(shown));
      return {
        presence: shown.map((userId) => ({
          userId,
          online: online.has(userId),
          lastSeenAt: online.has(userId)
            ? null
            : (lastSeen.get(userId) ?? null),
        })),
      };
    });
  }

  @SubscribeMessage('presence.unwatch')
  onPresenceUnwatch(socket: Socket, request: { userIds?: unknown }) {
    return this.handle(socket, async () => {
      for (const id of userIdsOf(request)) {
        await socket.leave(watchChannel(id));
      }
      return {};
    });
  }

  /** Updates since the device's last applied sequence number. */
  @SubscribeMessage('sync')
  onSync(socket: Socket, request: { sinceSeq?: number }) {
    return this.handle(socket, async (user) => {
      const sinceSeq = Math.max(0, Math.floor(Number(request?.sinceSeq) || 0));
      return this.updates.since(user.Id, sinceSeq);
    });
  }

  @SubscribeMessage('chats.list')
  onChatsList(
    socket: Socket,
    request: {
      before?: { lastActivityAt: string; id: number };
      folder?: ChatFolder;
    },
  ) {
    return this.handle(socket, (user) =>
      this.chats.list(
        user.Id,
        request?.before,
        request?.folder === 'archived' || request?.folder === 'requests'
          ? request.folder
          : 'main',
      ),
    );
  }

  /** The folder rows above the list: how many chats are archived, and how many requests wait. */
  @SubscribeMessage('chats.folders')
  onChatsFolders(socket: Socket) {
    return this.handle(socket, (user) => this.chats.folders(user.Id));
  }

  /** Pin, archive, mute, mark read or unread, clear or delete: one change for one or more chats. */
  @SubscribeMessage('chat.state')
  onChatState(
    socket: Socket,
    request: { chatIds?: unknown } & Record<string, unknown>,
  ) {
    return this.handle(socket, async (user) => {
      const chatIds = Array.isArray(request?.chatIds)
        ? [...new Set(request.chatIds.map(Number))].filter(Number.isInteger)
        : [];
      if (chatIds.length === 0 || chatIds.length > 100) {
        throw new ChatRuleError('Choose between 1 and 100 chats.');
      }
      const change = parseStateChange(request);
      if (!change) {
        throw new ChatRuleError(
          'Say what to change: pin, archive, mute, unread, clear, delete or accept.',
        );
      }
      const { chats, updates } = await this.chats.changeState(
        user.Id,
        chatIds,
        change,
      );
      this.publish(updates);
      if ('accept' in change) {
        // Contacts now: they can see each other's presence.
        await this.sharePresence([
          ...new Set([
            user.Id,
            ...chats.flatMap((c) => c.members.map((m) => m.Id)),
          ]),
        ]);
      }
      return {
        results: chats.map((c) => ({
          chatId: c.id,
          me: c.me,
          unreadCount: c.unreadCount,
        })),
      };
    });
  }

  /** Blocks someone: their messages are never delivered to you (product-spec.md §5.2). */
  @SubscribeMessage('user.block')
  onUserBlock(socket: Socket, request: { userId?: unknown }) {
    return this.handle(socket, async (user) => {
      const otherId = Number(request?.userId);
      const { updates } = await this.chats.block(user.Id, otherId);
      this.publish(updates);
      this.toUsers([user.Id, otherId]).emit('presence.changed');
      return {};
    });
  }

  /** Rings someone (docs/superpowers/specs/2026-12-15-one-to-one-calls-design.md). */
  @SubscribeMessage('call.start')
  onCallStart(socket: Socket, request: { userId?: unknown }) {
    return this.handle(socket, async (user) => {
      const call = await this.calls.start(user.Id, Number(request?.userId));
      await socket.join(callChannel(call.id));
      const from = { id: user.Id, name: user.displayName || user.username };
      this.toUsers([call.calleeId]).emit('call.incoming', { call, from });
      void this.pushRing(call.calleeId, call.id, from.name);
      return { call };
    });
  }

  @SubscribeMessage('call.accept')
  onCallAccept(socket: Socket, request: { callId?: unknown }) {
    return this.handle(socket, async (user) => {
      const { call, changed } = await this.calls.accept(
        user.Id,
        this.callId(request),
      );
      // The phone opens its microphone on this reply, so only the one that answered may get it.
      if (!changed) {
        throw new ChatRuleError('This call is no longer ringing.');
      }
      await socket.join(callChannel(call.id));
      return { call };
    });
  }

  @SubscribeMessage('call.decline')
  onCallDecline(socket: Socket, request: { callId?: unknown }) {
    return this.handle(socket, async (user) => ({
      call: (await this.calls.decline(user.Id, this.callId(request))).call,
    }));
  }

  /** Hang up, or cancel while it rings. */
  @SubscribeMessage('call.end')
  onCallEnd(socket: Socket, request: { callId?: unknown }) {
    return this.handle(socket, async (user) => ({
      call: (await this.calls.end(user.Id, this.callId(request))).call,
    }));
  }

  /** How a call stands, for a phone that was disconnected when it moved on. */
  @SubscribeMessage('call.get')
  onCallGet(socket: Socket, request: { callId?: unknown }) {
    return this.handle(socket, async (user) => {
      const call = await this.calls.get(this.callId(request));
      if (!call || (user.Id !== call.callerId && user.Id !== call.calleeId)) {
        throw new ChatRuleError('No such call.');
      }
      // Only a phone that still has the call asks; one whose app restarted doesn't know of it.
      if (call.state === 'active') {
        await socket.join(callChannel(call.id));
      }
      return { call };
    });
  }

  /** Your call history, newest first. */
  @SubscribeMessage('calls.list')
  onCallsList(socket: Socket) {
    return this.handle(socket, async (user) => ({
      calls: await this.calls.history(user.Id),
    }));
  }

  /** Where to relay the voice: only for someone in a call, so the relay isn't open to everyone. */
  @SubscribeMessage('call.ice')
  onCallIce(socket: Socket) {
    return this.handle(socket, async (user) => {
      if (!(await this.calls.activeFor(user.Id))) {
        throw new ChatRuleError('No such call.');
      }
      const server = relayFor(user.Id);
      return { servers: server ? [server] : [] };
    });
  }

  /** Passes a WebRTC offer, answer or candidate to the other person; the server never reads it. */
  @SubscribeMessage('call.signal')
  onCallSignal(socket: Socket, request: { callId?: unknown; data?: unknown }) {
    return this.handle(socket, async (user) => {
      const id = this.callId(request);
      const call = await this.calls.get(id);
      if (
        !call ||
        call.state === 'ended' ||
        (user.Id !== call.callerId && user.Id !== call.calleeId)
      ) {
        throw new ChatRuleError('No such call.');
      }
      const { data } = request;
      if (
        typeof data !== 'object' ||
        data === null ||
        Array.isArray(data) ||
        JSON.stringify(data).length > MAX_SIGNAL_LENGTH
      ) {
        throw new ChatRuleError('That call signal is not valid.');
      }
      const other = user.Id === call.callerId ? call.calleeId : call.callerId;
      this.toUsers([other]).emit('call.signal', { callId: id, data });
      return {};
    });
  }

  @SubscribeMessage('user.unblock')
  onUserUnblock(socket: Socket, request: { userId?: unknown }) {
    return this.handle(socket, async (user) => {
      const otherId = Number(request?.userId);
      const { updates } = await this.chats.unblock(user.Id, otherId);
      this.publish(updates);
      this.toUsers([user.Id, otherId]).emit('presence.changed');
      return {};
    });
  }

  @SubscribeMessage('blocks.list')
  onBlocksList(socket: Socket) {
    return this.handle(socket, async (user) => ({
      blocked: await this.chats.blockedPeople(user.Id),
    }));
  }

  /** A new order for your pinned chats: every pinned chat id, first to last. */
  @SubscribeMessage('chat.pins')
  onChatPins(socket: Socket, request: { chatIds?: unknown }) {
    return this.handle(socket, async (user) => {
      const chatIds = Array.isArray(request?.chatIds)
        ? request.chatIds.map(Number)
        : [];
      if (
        !chatIds.every(Number.isInteger) ||
        new Set(chatIds).size !== chatIds.length
      ) {
        throw new ChatRuleError('List each pinned chat once.');
      }
      const { chats, updates } = await this.chats.reorderPins(user.Id, chatIds);
      this.publish(updates);
      return {
        results: chats.map((c) => ({
          chatId: c.id,
          me: c.me,
          unreadCount: c.unreadCount,
        })),
      };
    });
  }

  @SubscribeMessage('chat.get')
  onChatGet(socket: Socket, request: { chatId: number }) {
    return this.handle(socket, async (user) => {
      const chat = await this.chats.summary(user.Id, Number(request?.chatId));
      if (!chat) {
        throw new ChatRuleError("You're not a member of that chat.");
      }
      return { chat };
    });
  }

  /** Opening a chat with someone: their existing direct chat, or none yet (a draft). */
  @SubscribeMessage('direct.open')
  onDirectOpen(socket: Socket, request: { userId: number }) {
    return this.handle(socket, async (user) => {
      const otherId = Number(request?.userId);
      const other =
        Number.isInteger(otherId) && otherId !== user.Id
          ? await this.userService.findByIdPromise(otherId)
          : null;
      if (!other) {
        throw new ChatRuleError("That person couldn't be found.");
      }
      const direct = await this.chats.findDirect(user.Id, other.Id);
      if (other.deletedAt && !direct) {
        throw new ChatRuleError("That person couldn't be found.");
      }
      const [partner] = await this.chats.withPhotoPrivacy(
        [toPublicUser(other)],
        user.Id,
      );
      return {
        partner: {
          ...partner,
          ...(await this.presenceOf(user.Id, other.Id)),
        },
        chat: direct ? await this.chats.summary(user.Id, direct.id) : null,
      };
    });
  }

  /** Opens a chat on this socket (typing goes to open chats) and returns its latest messages. */
  @SubscribeMessage('chat.open')
  onChatOpen(socket: Socket, request: { chatId: number }) {
    return this.handle(socket, async (user) => {
      const chatId = Number(request?.chatId);
      // Former members can read what they had; only members hear typing.
      const page = await this.messages.page(chatId, user.Id);
      if (await this.chats.isActiveMember(chatId, user.Id)) {
        await this.openChannel(socket, chatId);
      }
      return page;
    });
  }

  @SubscribeMessage('chat.close')
  onChatClose(socket: Socket) {
    return this.handle(socket, async () => {
      await this.closeChannels(socket);
      return {};
    });
  }

  @SubscribeMessage('messages.page')
  onMessagesPage(socket: Socket, request: { chatId: number; before?: number }) {
    return this.handle(socket, (user) =>
      this.messages.page(
        Number(request?.chatId),
        user.Id,
        Number(request?.before) || undefined,
      ),
    );
  }

  /**
   * Sends a message to a chat (`chatId`) or to a person (`toUserId`, which creates the direct chat
   * on the first message). Idempotent on `clientMessageId`, and ordered per socket.
   */
  @SubscribeMessage('message.send')
  onMessageSend(
    socket: Socket,
    request: {
      clientMessageId: string;
      chatId?: number;
      toUserId?: number;
      replyToMessageId?: number;
    } & MessageContent,
  ) {
    return this.handle(socket, (user) =>
      this.inOrder(`send:${socket.id}`, async () => {
        this.limiter.take('message', user.Id);
        const result = await this.messages.send({
          senderId: user.Id,
          clientMessageId: request?.clientMessageId,
          text: request?.text,
          ciphertext: request?.ciphertext,
          epoch: request?.epoch,
          members: request?.members,
          chatId:
            request?.chatId !== undefined ? Number(request.chatId) : undefined,
          toUserId:
            request?.toUserId !== undefined
              ? Number(request.toUserId)
              : undefined,
          replyToMessageId:
            request?.replyToMessageId !== undefined &&
            request?.replyToMessageId !== null
              ? Number(request.replyToMessageId)
              : undefined,
        });
        if (result.createdChat) {
          // The sender is looking at this chat already.
          await this.openChannel(socket, result.chatId);
        }
        this.publish(result.updates);
        // Presence is shared once the recipient accepts (a stranger's first message is a request),
        // or straight away when they have message requests off.
        if (result.createdChat) {
          const active = await this.chats.activeMemberIds(result.chatId);
          if (active.length > 1) {
            await this.sharePresence(active);
          }
        }
        if (!result.duplicate) {
          void this.notify(result.message);
        }
        return { message: result.message, chatId: result.chatId };
      }),
    );
  }

  /** Your settings (product-spec.md §5.4, §6.2 and §7), the same on every device. */
  @SubscribeMessage('settings.get')
  onSettingsGet(socket: Socket) {
    return this.handle(socket, (user) =>
      this.inOrder(`settings:${user.Id}`, async () => ({
        settings: await this.allSettings(user.Id),
      })),
    );
  }

  /** Changes any of the settings that `settings.get` returns. Your other devices follow. */
  @SubscribeMessage('settings.update')
  onSettingsUpdate(socket: Socket, request: Record<string, unknown>) {
    // In turn, so the last answer any device hears is the newest.
    return this.handle(socket, (user) =>
      this.inOrder(`settings:${user.Id}`, () =>
        this.updateSettings(user, request),
      ),
    );
  }

  private async updateSettings(user: IUser, request: Record<string, unknown>) {
    const {
      readReceipts,
      keepArchived,
      enterToSend,
      messageRequests,
      theme,
      textSize,
      lastSeenVisibility,
      photoVisibility,
      groupAddPolicy,
      callPolicy,
      ...notify
    } = request ?? {};
    const privacy = Object.fromEntries(
      Object.entries({
        lastSeenVisibility,
        photoVisibility,
        groupAddPolicy,
        callPolicy,
      }).filter(([, v]) => v !== undefined),
    );
    if (readReceipts !== undefined && typeof readReceipts !== 'boolean') {
      throw new ChatRuleError('Say whether read receipts are on or off.');
    }
    const flags = Object.entries({
      keepArchived,
      enterToSend,
      messageRequests,
    }).filter(([, v]) => v !== undefined) as [
      'keepArchived' | 'enterToSend' | 'messageRequests',
      unknown,
    ][];
    if (flags.some(([, v]) => typeof v !== 'boolean')) {
      throw new ChatRuleError('Say whether that setting is on or off.');
    }
    if (
      theme !== undefined &&
      !['system', 'light', 'dark'].includes(theme as string)
    ) {
      throw new ChatRuleError('Choose the system, light or dark theme.');
    }
    if (
      textSize !== undefined &&
      !['small', 'default', 'large'].includes(textSize as string)
    ) {
      throw new ChatRuleError('Choose small, default or large text.');
    }
    const before = await this.chats.presenceAudience(user.Id);
    await this.chats.setPrivacy(user.Id, privacy);
    if (lastSeenVisibility !== undefined) {
      await this.refreshPresence(user.Id, before);
    }
    if (photoVisibility !== undefined) {
      await this.onProfileUpdated(
        toPublicUser(await this.userService.findByIdPromise(user.Id)),
      );
    }
    if (theme !== undefined) {
      await this.chats.setChatFlag(
        user.Id,
        'theme',
        theme as ChatPreferences['theme'],
      );
    }
    if (textSize !== undefined) {
      await this.chats.setChatFlag(
        user.Id,
        'textSize',
        textSize as ChatPreferences['textSize'],
      );
    }
    for (const [key, on] of flags) {
      await this.chats.setChatFlag(user.Id, key, on as boolean);
    }
    if (Object.keys(notify).length > 0) {
      try {
        await this.notifications.update(user.Id, notify);
      } catch (error) {
        if (error instanceof NotificationRuleError) {
          throw new ChatRuleError(error.message);
        }
        throw error;
      }
    }
    if (typeof readReceipts === 'boolean') {
      const { updates } = await this.chats.setReadReceipts(
        user.Id,
        readReceipts,
      );
      this.publish(updates);
    }
    const settings = await this.allSettings(user.Id);
    this.server.to(userChannel(user.Id)).emit('settings', settings);
    return { settings };
  }

  /** This device received a chat's messages up to `upTo` (protocol: delivered receipts). */
  @SubscribeMessage('chat.delivered')
  onChatDelivered(socket: Socket, request: { chatId: number; upTo: number }) {
    return this.handle(socket, async (user) => {
      const { updates } = await this.messages.markDelivered(
        Number(request?.chatId),
        user.Id,
        Math.max(0, Math.floor(Number(request?.upTo) || 0)),
      );
      this.publish(updates);
      return {};
    });
  }

  /** Who your message reached and who read it, with times (ux-design.md §3.6). */
  @SubscribeMessage('message.info')
  onMessageInfo(socket: Socket, request: { messageId?: unknown }) {
    return this.handle(socket, (user) =>
      this.chats.messageInfo(user.Id, Number(request?.messageId)),
    );
  }

  // ---- Encrypted chats (architecture.md §7). The device is the one this session registered. ----

  /** Starts an encrypted chat with a person, or with yourself for Notes to self. */
  @SubscribeMessage('mls.create')
  onMlsCreate(socket: Socket, request: Record<string, unknown>) {
    return this.handle(socket, async (user) => {
      const { updates, ...result } = await this.mls.create(
        user.Id,
        socket.data.sessionId as string,
        request,
      );
      this.publish(updates);
      return result;
    });
  }

  /** Creates an encrypted group, like `group.create`. */
  @SubscribeMessage('mls.createGroup')
  onMlsCreateGroup(socket: Socket, request: Record<string, unknown>) {
    return this.handle(socket, async (user) => {
      const { updates, memberIds, ...result } = await this.mls.createGroup(
        user.Id,
        socket.data.sessionId as string,
        request,
      );
      this.publish(updates);
      if (updates.length) {
        await this.sharePresence(memberIds);
      }
      return result;
    });
  }

  /** Changes a group's keys or rejoins it. In line with this socket's messages. */
  @SubscribeMessage('mls.commit')
  onMlsCommit(socket: Socket, request: Record<string, unknown>) {
    return this.handle(socket, (user) =>
      this.inOrder(`send:${socket.id}`, async () => {
        this.limiter.take('commit', user.Id);
        const { updates, ...result } = await this.mls.commit(
          user.Id,
          socket.data.sessionId as string,
          request,
        );
        this.publish(updates);
        return result;
      }),
    );
  }

  @SubscribeMessage('mls.group')
  onMlsGroup(socket: Socket, request: { chatId?: unknown }) {
    return this.handle(socket, (user) =>
      this.mls.group(
        user.Id,
        socket.data.sessionId as string,
        Number(request?.chatId),
      ),
    );
  }

  @SubscribeMessage('mls.groups')
  onMlsGroups(socket: Socket) {
    return this.handle(socket, (user) => this.mls.groups(user.Id));
  }

  /** Whose devices belong in a group's keys now: whoever writes next brings them up to date. */
  @SubscribeMessage('mls.members')
  onMlsMembers(socket: Socket, request: { chatId?: unknown }) {
    return this.handle(socket, (user) =>
      this.mls.members(
        user.Id,
        socket.data.sessionId as string,
        Number(request?.chatId),
      ),
    );
  }

  @SubscribeMessage('mls.welcomes')
  onMlsWelcomes(socket: Socket) {
    return this.handle(socket, () =>
      this.mls.welcomes(socket.data.sessionId as string),
    );
  }

  @SubscribeMessage('mls.joined')
  onMlsJoined(socket: Socket, request: { chatId?: unknown }) {
    return this.handle(socket, () =>
      this.mls.joined(socket.data.sessionId as string, Number(request?.chatId)),
    );
  }

  /** Edit your own message's text, within 15 minutes of sending it. */
  @SubscribeMessage('message.edit')
  onMessageEdit(
    socket: Socket,
    request: { messageId?: unknown } & MessageContent,
  ) {
    return this.handle(socket, async (user) => {
      this.limiter.take('message', user.Id);
      const { message, updates } = await this.messages.edit(
        user.Id,
        Number(request?.messageId),
        request ?? {},
      );
      this.publish(updates);
      return { message };
    });
  }

  /** Your reaction to a message: one emoji, or `null` to take it away. */
  @SubscribeMessage('message.react')
  onMessageReact(
    socket: Socket,
    request: { messageId?: unknown; emoji?: unknown },
  ) {
    return this.handle(socket, async (user) => {
      const { updates } = await this.reactions.react(
        user.Id,
        Number(request?.messageId),
        request?.emoji,
      );
      this.publish(updates);
      return {};
    });
  }

  /** Saves messages for later, or takes them back; nobody else can tell. */
  @SubscribeMessage('message.save')
  onMessageSave(
    socket: Socket,
    request: { messageIds?: unknown; saved?: unknown },
  ) {
    return this.handle(socket, async (user) => {
      const messageIds = messageIdsOf(request?.messageIds);
      if (typeof request?.saved !== 'boolean') {
        throw new ChatRuleError('Say whether to save or unsave.');
      }
      const { updates } = await this.savedMessages.set(
        user.Id,
        messageIds,
        request.saved,
      );
      this.publish(updates);
      return {};
    });
  }

  /** Your saved messages, a page at a time, newest save first. */
  @SubscribeMessage('saved.list')
  onSavedList(socket: Socket, request: { before?: unknown }) {
    return this.handle(socket, (user) =>
      this.savedMessages.list(user.Id, Number(request?.before) || undefined),
    );
  }

  /** Delete for me (`scope: 'me'`) or for everyone (`'all'`), one or more messages. */
  @SubscribeMessage('message.delete')
  onMessageDelete(
    socket: Socket,
    request: { messageIds?: unknown; scope?: unknown },
  ) {
    return this.handle(socket, async (user) => {
      const messageIds = messageIdsOf(request?.messageIds);
      const scope = request?.scope;
      if (scope !== 'me' && scope !== 'all') {
        throw new ChatRuleError("Say who it's deleted for: me or all.");
      }
      const { updates } = await this.messages.delete(
        user.Id,
        messageIds,
        scope,
      );
      this.publish(updates);
      return {};
    });
  }

  @SubscribeMessage('chat.read')
  onChatRead(socket: Socket, request: { chatId: number; upTo: number }) {
    return this.handle(socket, async (user) => {
      const { updates } = await this.messages.markRead(
        Number(request?.chatId),
        user.Id,
        Math.max(0, Math.floor(Number(request?.upTo) || 0)),
      );
      this.publish(updates);
      return {};
    });
  }

  @SubscribeMessage('group.create')
  onGroupCreate(
    socket: Socket,
    request: { title: string; description?: string; memberIds: number[] },
  ) {
    return this.handle(socket, async (user) => {
      await this.mls.refusePlainGroup(user.Id, request?.memberIds);
      const { chat, memberIds, updates } = await this.chats.createGroup(
        user.Id,
        {
          title: request?.title,
          description: request?.description,
          memberIds: Array.isArray(request?.memberIds)
            ? request.memberIds.map(Number)
            : [],
        },
      );
      this.publish(updates);
      await this.sharePresence(memberIds);
      return { chat };
    });
  }

  @SubscribeMessage('group.update')
  onGroupUpdate(socket: Socket, request: Record<string, unknown>) {
    return this.group(socket, (userId) =>
      this.groups.update(userId, Number(request?.chatId), request ?? {}),
    );
  }

  @SubscribeMessage('group.settings')
  onGroupSettings(socket: Socket, request: Record<string, unknown>) {
    return this.group(socket, (userId) =>
      this.groups.settings(userId, Number(request?.chatId), request ?? {}),
    );
  }

  @SubscribeMessage('group.add')
  onGroupAdd(socket: Socket, request: { chatId?: unknown; userIds?: unknown }) {
    return this.group(socket, (userId) =>
      this.groups.add(
        userId,
        Number(request?.chatId),
        Array.isArray(request?.userIds) ? request.userIds.map(Number) : [],
      ),
    );
  }

  @SubscribeMessage('group.remove')
  onGroupRemove(
    socket: Socket,
    request: { chatId?: unknown; userId?: unknown },
  ) {
    return this.group(socket, (userId) =>
      this.groups.remove(
        userId,
        Number(request?.chatId),
        Number(request?.userId),
      ),
    );
  }

  @SubscribeMessage('group.role')
  onGroupRole(
    socket: Socket,
    request: { chatId?: unknown; userId?: unknown; role?: unknown },
  ) {
    return this.group(socket, (userId) =>
      this.groups.setRole(
        userId,
        Number(request?.chatId),
        Number(request?.userId),
        request?.role,
      ),
    );
  }

  @SubscribeMessage('group.leave')
  onGroupLeave(
    socket: Socket,
    request: { chatId?: unknown; newOwnerId?: unknown },
  ) {
    return this.group(socket, (userId) =>
      this.groups.leave(
        userId,
        Number(request?.chatId),
        Number(request?.newOwnerId) || undefined,
      ),
    );
  }

  @SubscribeMessage('group.delete')
  onGroupDelete(socket: Socket, request: { chatId?: unknown }) {
    return this.group(socket, (userId) =>
      this.groups.delete(userId, Number(request?.chatId)),
    );
  }

  @SubscribeMessage('typing')
  onTyping(socket: Socket, request: { chatId: number }) {
    const user = this.userOf(socket);
    const chatId = Number(request?.chatId);
    // Only a socket that opened the chat (and so passed the membership check) can type into it.
    if (!user || !socket.rooms.has(chatChannel(chatId))) {
      return;
    }
    try {
      this.limiter.take('typing', user.Id);
    } catch {
      return;
    }
    socket
      .to(chatChannel(chatId))
      .except(userChannel(user.Id))
      .emit('typing', {
        chatId,
        user: {
          Id: user.Id,
          username: user.username,
          displayName: user.displayName ?? null,
        },
      });
  }

  private group(socket: Socket, run: (userId: number) => Promise<GroupChange>) {
    return this.handle(socket, async (user) => {
      await this.applyGroupChange(await run(user.Id));
      return {};
    });
  }

  private async applyGroupChange(change: GroupChange) {
    // People who are out stop hearing the chat before anything else is sent.
    if (change.gone.length) {
      this.server
        .in(change.gone.map(userChannel))
        .socketsLeave(chatChannel(change.chatId));
    }
    this.publish(change.updates);
    if (change.joined.length) {
      await this.sharePresence(change.memberIds);
    }
  }

  /**
   * Last seen was hidden or shown again: open apps on both sides follow at once. Hiding it says
   * only "not online", never when; it works both ways, so the person's own list changes too.
   */
  private async refreshPresence(userId: number, before: number[]) {
    const after = await this.chats.presenceAudience(userId);
    await this.tellPresence(
      before.filter((id) => !after.includes(id)),
      { userId, online: false },
    );
    await this.tellPresence(
      after.filter((id) => !before.includes(id)),
      { userId, online: true },
    );
    this.server
      .to(userChannel(userId))
      .except(WATCHERS)
      .emit('onlineUsers', await this.onlineAmong(after));
    this.toUsers([userId]).emit('presence.changed');
  }

  /** Runs a request handler and turns its result into an acknowledgement. */
  private async handle<T extends object>(
    socket: Socket,
    run: (user: IUser) => Promise<T>,
  ): Promise<Ack<T>> {
    await this.arrivals.get(socket);
    const user = this.userOf(socket);
    if (!user) {
      return { ok: false, error: 'Your session has ended. Sign in again.' };
    }
    try {
      this.limiter.take('request', user.Id);
      return { ok: true, ...(await run(user)) };
    } catch (error) {
      if (error instanceof RateLimitError) {
        const { message, retryAfter } = error;
        return { ok: false, error: message, retryAfter };
      }
      if (error instanceof ChatRuleError) {
        return {
          ok: false,
          error: error.message,
          ...(error.code && { code: error.code }),
        };
      }
      this.logger.error(
        error instanceof Error ? error.stack : JSON.stringify(error),
      );
      // Not a refusal: asking again may work.
      return {
        ok: false,
        error: 'Something went wrong. Try again.',
        code: 'failed',
      };
    }
  }

  /**
   * Runs tasks with the same key one after another: a sender's messages are stored in the order
   * they were sent, and settings are announced in the order they changed.
   */
  private inOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(task);
    const end = next
      .catch(() => undefined)
      .then(() => {
        if (this.queues.get(key) === end) {
          this.queues.delete(key);
        }
      });
    this.queues.set(key, end);
    return next;
  }

  private callId(request: { callId?: unknown }): number {
    const id = Number(request?.callId);
    if (!Number.isInteger(id)) {
      throw new ChatRuleError('No such call.');
    }
    return id;
  }

  /** Both people see every move of a call; once it ends, the history line follows as a message. */
  private async onCallChange({ call, updates }: CallChange) {
    try {
      this.toUsers([call.callerId, call.calleeId]).emit('call.state', { call });
      this.publish(updates);
      if (call.state === 'ended' && !call.answeredAt) {
        // Never answered: take the ring off the callee's phone.
        await this.pushToDevices(call.calleeId, {
          type: 'call.end',
          callId: `${call.id}`,
        });
      }
    } catch (error) {
      this.logger.error(
        `Call ${call.id} update failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  /**
   * A push for a new call, so a closed or dozing app wakes; the app shows one ring per call id.
   * None in do not disturb or quiet hours, and no name with previews off (product-spec.md §6.1).
   */
  private async pushRing(calleeId: number, callId: number, name: string) {
    try {
      const settings = await this.notifications.settings(calleeId);
      if (!mayDisturb(settings)) {
        return;
      }
      await this.pushToDevices(calleeId, {
        type: 'call',
        callId: `${callId}`,
        ...(settings.notifyPreviews && { name }),
      });
    } catch (error) {
      this.logger.error(
        `Call push failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  /** A data push to every Android device of one person, open or not. */
  private async pushToDevices(userId: number, data: Record<string, string>) {
    if (!this.devices.enabled) {
      return;
    }
    try {
      for (const { token } of await this.notifications.devicesFor(
        [userId],
        [],
      )) {
        const outcome = await this.devices.send(token, data);
        this.metrics.pushed('android', outcome);
        if (outcome === 'gone') {
          await this.notifications.forgetDevice(token);
        }
      }
    } catch (error) {
      this.logger.error(
        `Call push failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  /** A connection dropped: if neither phone still has the call, end it unless one comes back for it. */
  private async watchCall(userId: number) {
    const call = await this.calls.activeFor(userId);
    if (call?.state !== 'active' || (await this.isHeld(call.id))) {
      return;
    }
    setTimeout(
      () => void this.dropCall(call.id),
      Number(process.env.CALL_GONE_MS ?? CALL_GONE_MS),
    ).unref();
  }

  private async dropCall(callId: number) {
    try {
      const call = await this.calls.get(callId);
      if (call?.state === 'active' && !(await this.isHeld(callId))) {
        await this.calls.expire(callId);
      }
    } catch (error) {
      this.logger.debug(
        `Dropping call ${callId} skipped: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  /** Pushes committed updates to each recipient's devices. */
  private publish(updates: Addressed[]) {
    for (const { userId, update } of updates) {
      this.server.to(userChannel(userId)).emit('update', update);
    }
  }

  private async allSettings(userId: number) {
    return {
      readReceipts: await this.chats.readReceipts(userId),
      ...(await this.chats.chatFlags(userId)),
      ...(await this.chats.privacyOf([userId])).get(userId),
      ...(await this.notifications.settings(userId)),
    };
  }

  /**
   * Tells the recipients about a new message (architecture.md §8). Open tabs get `notify` and
   * decide for themselves whether to show it: they know if the chat is on screen. A browser with
   * no Huginn tab open gets a Web Push instead, so each device hears once. Runs after the send is
   * acknowledged; a failure here never fails the send.
   */
  private async notify(message: MessageDto) {
    try {
      const notices = await this.notifications.noticesFor(message);
      if (notices.length === 0) {
        return;
      }
      const userIds = notices.map((n) => n.userId);
      const sockets = await this.server
        .in(userIds.map(userChannel))
        .fetchSockets();
      const openSessions = [
        ...new Set(
          sockets
            .map((s) => s.data?.sessionId as string | undefined)
            .filter((id): id is string => typeof id === 'string'),
        ),
      ];
      const byUser = new Map<number, Notice>(notices.map((n) => [n.userId, n]));
      for (const notice of notices) {
        this.server.to(userChannel(notice.userId)).emit('notify', notice);
      }
      // Each channel is optional on its own.
      await Promise.all([
        this.webPush(userIds, openSessions, byUser),
        this.devicePush(userIds, openSessions, byUser),
      ]);
    } catch (error) {
      this.logger.error(
        `Notifications for message ${message.id} failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
      );
    }
  }

  private async webPush(
    userIds: number[],
    openSessions: string[],
    byUser: Map<number, Notice>,
  ) {
    if (!this.push.publicKey) {
      return;
    }
    const targets = await this.notifications.subscriptionsFor(
      userIds,
      openSessions,
    );
    if (targets.length === 0) {
      return;
    }
    const unread = await this.notifications.unreadTotals(
      targets.map((target) => target.userId),
    );
    await Promise.all(
      targets.map(async (target) => {
        const notice = byUser.get(target.userId);
        const outcome = await this.push.send(target, {
          chatId: notice.chatId,
          messageId: notice.messageId,
          title: notice.title,
          body: notice.body,
          sound: notice.sound,
          unread: unread.get(target.userId) ?? 0,
        });
        this.metrics.pushed('web', outcome);
        if (outcome === 'gone') {
          await this.notifications.forget(target.endpoint);
        }
      }),
    );
  }

  private async devicePush(
    userIds: number[],
    openSessions: string[],
    byUser: Map<number, Notice>,
  ) {
    if (!this.devices.enabled) {
      return;
    }
    const targets = await this.notifications.devicesFor(userIds, openSessions);
    await Promise.all(
      targets.map(async ({ userId, token }) => {
        const notice = byUser.get(userId);
        // FCM data values are strings; with previews off there is no title or body.
        const data: Record<string, string> = {
          chatId: `${notice.chatId}`,
          messageId: `${notice.messageId}`,
          sound: `${notice.sound}`,
          ...(notice.title !== null ? { title: notice.title } : {}),
          ...(notice.body !== null ? { body: notice.body } : {}),
          // The phone fetches and decrypts it, together with anything it missed before.
          ...(notice.encrypted ? { encrypted: 'true' } : {}),
        };
        const outcome = await this.devices.send(token, data);
        this.metrics.pushed('android', outcome);
        if (outcome === 'gone') {
          await this.notifications.forgetDevice(token);
        }
      }),
    );
  }

  /** Someone changed their name, photo or bio: tell the people who can see them. */
  private async onProfileUpdated(user: IPublicUser) {
    for (const socket of await this.server
      .in(userChannel(user.Id))
      .fetchSockets()) {
      socket.data.user = { ...socket.data.user, ...user };
    }
    const contacts = await this.chats.contactIds(user.Id);
    const [shown] = await this.chats.withPhotoPrivacy([user]);
    this.toUsers(contacts).emit('userUpdated', shown);
    this.toUsers([user.Id]).emit('userUpdated', user);
  }

  /** Open apps rename the person to "Deleted account" and stop showing them online. */
  private async onAccountDeleted({ user, audience, updates }: AccountDeleted) {
    this.publish(updates as Addressed[]);
    this.toUsers(audience).emit('userUpdated', user);
    await this.tellPresence(audience, { userId: user.Id, online: false });
  }

  private async openChannel(socket: Socket, chatId: number) {
    await this.closeChannels(socket);
    await socket.join(chatChannel(chatId));
  }

  private async closeChannels(socket: Socket) {
    for (const channel of socket.rooms) {
      if (channel.startsWith('chat:')) {
        await socket.leave(channel);
      }
    }
  }

  /** Every tab of these users. An empty list emits to nobody (`server.to([])` would broadcast). */
  private toUsers(userIds: number[]): {
    emit: (event: string, ...args: unknown[]) => void;
  } {
    if (userIds.length === 0) {
      return { emit: () => undefined };
    }
    return this.server.to(userIds.map(userChannel));
  }

  private async isOnline(userId: number): Promise<boolean> {
    return (
      (await this.server.in(userChannel(userId)).fetchSockets()).length > 0
    );
  }

  private async isHeld(callId: number): Promise<boolean> {
    return (
      (await this.server.in(callChannel(callId)).fetchSockets()).length > 0
    );
  }

  private async onlineAmong(userIds: number[]): Promise<number[]> {
    const online: number[] = [];
    for (const id of userIds) {
      // Someone who just left still counts as online until the grace period ends.
      if (this.leaving.has(id) || (await this.isOnline(id))) {
        online.push(id);
      }
    }
    return online;
  }

  /** New contacts (a new chat or group): send each member which of the others are online. */
  private async sharePresence(userIds: number[]) {
    const online = await this.onlineAmong(userIds);
    // Nobody hears about someone they blocked, or who blocked them.
    const blocks = userIds.length ? await this.chats.blocksAmong(userIds) : [];
    const hidden = (a: number, b: number) =>
      blocks.some(
        (x) =>
          (x.blockerId === a && x.blockedId === b) ||
          (x.blockerId === b && x.blockedId === a),
      );
    const privacy = await this.chats.privacyOf(userIds);
    const showing = (id: number) =>
      privacy.get(id)?.lastSeenVisibility !== 'nobody';
    for (const id of userIds) {
      this.server
        .to(userChannel(id))
        .except(WATCHERS)
        .emit(
          'presenceBatch',
          showing(id)
            ? online.filter((o) => o !== id && !hidden(id, o) && showing(o))
            : [],
        );
    }
    this.toUsers(userIds).emit('presence.changed');
  }

  private userOf(socket: Socket): IUser | undefined {
    return socket.data?.user as IUser | undefined;
  }

  /** Signed out (or the session was revoked): its sockets stop at once, in every tab. */
  private endSession(sessionId: string) {
    const channel = this.server?.to(sessionChannel(sessionId));
    channel?.emit('unauthorized', { message: 'You signed out.' });
    channel?.disconnectSockets(true);
  }

  private reject(socket: Socket, reason = 'no valid session') {
    this.logger.warn(`Rejected socket ${socket.id}: ${reason}`);
    socket.emit('unauthorized', {
      message: 'Your session has ended. Sign in again.',
    });
    socket.disconnect();
  }
}

function userIdsOf(request: { userIds?: unknown }): number[] {
  return Array.isArray(request?.userIds)
    ? [...new Set(request.userIds.map(Number))].filter(Number.isInteger)
    : [];
}

/** Exactly one recognised change, with a valid value; anything else is refused. */
function parseStateChange(
  request: Record<string, unknown>,
): ChatStateChange | null {
  const keys = [
    'pin',
    'archive',
    'mute',
    'unread',
    'clear',
    'delete',
    'accept',
  ].filter((k) => request?.[k] !== undefined);
  if (keys.length !== 1) {
    return null;
  }
  const value = request[keys[0]];
  if (keys[0] === 'mute') {
    const mutes: MuteFor[] = ['8h', '1w', 'always', null];
    return mutes.includes(value as MuteFor) ? { mute: value as MuteFor } : null;
  }
  if (keys[0] === 'clear' || keys[0] === 'delete' || keys[0] === 'accept') {
    // There's no undoing any of these, so only `true` means anything.
    if (value !== true) {
      return null;
    }
    return keys[0] === 'clear'
      ? { clear: true }
      : keys[0] === 'delete'
        ? { delete: true }
        : { accept: true };
  }
  if (typeof value !== 'boolean') {
    return null;
  }
  return keys[0] === 'pin'
    ? { pin: value }
    : keys[0] === 'archive'
      ? { archive: value }
      : { unread: value };
}
