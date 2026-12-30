import { Injectable, computed, inject, signal } from '@angular/core';
import { Subject, debounceTime } from 'rxjs';
import {
  Ack,
  Chat,
  ChatCursor,
  ChatMessage,
  ChatStateChange,
  ChatStateResult,
  MessageInfoEntry,
  MyChatState,
  Notice,
  NotificationSettings,
  PROTOCOL_VERSION,
  SavedMessage,
  Settings,
  TypingEvent,
  Update,
} from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { DevicePrefs } from 'src/app/core/device-prefs.service';
import { Behind, CantSend, Encryption, Sealed } from '../encryption/encryption.service';
import { isRequest } from '../helpers/chat-display';
import { ChatsStore } from '../state/chats.store';
import { LocalDb, OutboxEntry } from '../state/local-db';
import { MessagesStore } from '../state/messages.store';
import { DraftsStore } from '../state/drafts.store';
import { OutboxStore } from '../state/outbox.store';
import { CustomSocketService } from './custom-socket.service';
import { PresenceWatches } from './presence-watches';

export type ConnectionState = 'connecting' | 'online' | 'offline';

const OFFLINE = "You're offline. Try again when the connection is back.";
/** As the server cuts them. */
const PREVIEW_LENGTH = 120;
/** Wait before going through the updates again after one couldn't be worked through. */
const RESYNC_MS = 5000;
/** How often to encrypt a message again because the chat's keys changed meanwhile. */
const SEND_TRIES = 3;
/** Wait before retrying a send the server didn't acknowledge. */
const RETRY_MS = 3000;
/** Delivered receipts go out at most this often, one per chat (architecture.md §6). */
const DELIVERED_BATCH_MS = 300;
/** Rows come and go in bursts (scrolling, opening a chat): watch who is left once it settles. */
const WATCH_BATCH_MS = 50;
/** As many people as the server lets one connection watch. */
const MAX_WATCHED = 500;

interface Hello {
  protocol: number;
  seq: number;
  /** Whether new chats are encrypted; missing on servers that can't encrypt. */
  encryption?: boolean;
}

interface Presence {
  userId: number;
  online: boolean;
  /** Missing when it isn't shared, null when it isn't known. */
  lastSeenAt?: string | null;
}

/**
 * The client half of realtime protocol v1 (docs/huginn/architecture.md §4–6).
 *
 * - On every (re)connect the server says `hello { seq }`. The engine catches up from the last
 *   update it applied (`sync`), or reloads the chat list when this device has nothing yet or
 *   fell too far behind.
 * - Live `update`s apply in sequence order. A gap (a missed update) triggers a catch-up first.
 * - Updates are worked through one at a time (`inFeed`): encrypted ones have to be decrypted in
 *   order, and each only once.
 * - Sends go through the outbox and are retried until acknowledged; the server stores each
 *   clientMessageId once, so retries are safe.
 */
@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly socket = inject(CustomSocketService);
  private readonly db = inject(LocalDb);
  private readonly chats = inject(ChatsStore);
  private readonly messages = inject(MessagesStore);
  private readonly outbox = inject(OutboxStore);
  private readonly drafts = inject(DraftsStore);
  private readonly prefs = inject(DevicePrefs);
  private readonly watches = inject(PresenceWatches);
  private readonly encryption = inject(Encryption);

  readonly connection = signal<ConnectionState>('connecting');
  /** Who is online, of the people on screen (see `PresenceWatches`). */
  readonly onlineIds = signal(new Set<number>());
  /** When the others on screen were last here, as far as they (and you) share it. */
  readonly lastSeen = signal(new Map<number, string>());
  /** Everyone you blocked, newest first; null until the server has answered. */
  readonly blocked = signal<IUser[] | null>(null);
  readonly blockedIds = computed(() => new Set((this.blocked() ?? []).map((user) => user.Id)));
  /** Things worth a toast: being added to a group, a send the server refused. */
  readonly notices = new Subject<{ kind: 'info' | 'error'; text: string }>();
  readonly unauthorized = new Subject<string>();
  readonly typing = new Subject<TypingEvent>();
  /** Every update, once this device has taken it in. */
  readonly applied = new Subject<Update>();
  readonly userUpdated = new Subject<IUser>();
  /** All your settings; null until the server has answered. */
  readonly settings = signal<Settings | null>(null);
  /** The server couldn't say what your settings are. */
  readonly settingsFailed = signal(false);
  /** Notification settings (product-spec.md §6.2), the same on every device. */
  readonly notificationSettings = signal<NotificationSettings>({
    notifyPreviews: true,
    notifySounds: true,
    groupNotifyMode: 'all',
    mentionsBreakMute: true,
    dndUntil: null,
    quietHours: false,
    quietStart: '22:00',
    quietEnd: '07:00',
    quietZone: null,
  });
  /** A new message worth telling you about. NotificationsService decides how. */
  readonly notify = new Subject<Notice>();
  /** A chat was read, here or elsewhere: its notification can go. */
  readonly read = new Subject<number>();

  private me: IUser | null = null;
  private seq = 0;
  /** `seq` is a place in the updates that this device's chats belong to. */
  private synced = false;
  private catchingUp = false;
  /** What happens to the updates, one thing after the other. */
  private feed: Promise<unknown> = Promise.resolve();
  private resyncTimer: ReturnType<typeof setTimeout> | undefined;
  private flushing = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** The chat on screen: its messages don't count as unread while the tab is visible. */
  private viewingChatId: number | undefined;
  private started = false;
  /** Newest message received per chat, waiting to be reported as delivered. */
  private deliveredQueue = new Map<number, number>();
  private deliveredTimer: ReturnType<typeof setTimeout> | undefined;
  /** The people the server is telling this connection about. */
  private readonly watched = new Set<number>();

  constructor() {
    const socket = this.socket;
    socket.on('connect', () => this.connection.set('connecting'));
    socket.on('disconnect', () => this.connection.set('offline'));
    socket.on('connect_error', () => this.connection.set('offline'));
    socket.ioSocket.io.on('reconnect_attempt', () => this.connection.set('connecting'));
    socket.on('hello', (hello: Hello) => void this.onHello(hello));
    socket.on('update', (update: Update) => void this.inFeed(() => this.onUpdate(update)));
    socket.on('unauthorized', ({ message }: { message: string }) => this.unauthorized.next(message));
    socket.on('typing', (event: TypingEvent) => this.typing.next(event));
    socket.on('userUpdated', (user: IUser) => this.onUserUpdated(user));
    socket.on('settings', (settings: Settings) => this.applySettings(settings));
    socket.on('notify', (notice: Notice) => this.notify.next(notice));
    socket.on('presence.changed', () => this.rewatch());
    socket.on('presence', (presence: Presence) => {
      if (this.watched.has(presence.userId)) {
        this.setPresence([presence.userId], [presence]);
      }
    });
    this.watches.changed.pipe(debounceTime(WATCH_BATCH_MS)).subscribe(() => void this.syncWatches());
  }

  /** Shows the device's copy at once, then connects and catches up. */
  async start(me: IUser) {
    if (this.started && this.me?.Id === me.Id) {
      this.socket.connectAs(me.Id!);
      return;
    }
    this.stop();
    this.started = true;
    this.me = me;
    this.db.open(me.Id!);
    this.encryption.start(me.Id!);
    const [chats, outbox, seq, drafts, requestsSeen, next] = await Promise.all([
      this.db.getChats(),
      this.db.getOutbox(),
      this.db.getSeq(),
      this.db.getDrafts(),
      this.db.getRequestsSeen(),
      this.db.getChatsNext(),
    ]);
    if (this.me?.Id !== me.Id) {
      return; // signed out while the cache loaded
    }
    // With a place in the updates, even no chats at all is a known state: what came since is in them,
    // and encrypted messages can be read nowhere else. A device that never kept where its chat list
    // ends loads the list again.
    this.synced = seq !== null && next !== undefined;
    this.chats.restore(chats, requestsSeen, next ?? null, this.synced);
    this.outbox.restore(outbox);
    this.drafts.restore(drafts);
    this.seq = seq ?? 0;
    this.connection.set('connecting');
    this.socket.connectAs(me.Id!);
  }

  stop() {
    this.started = false;
    this.me = null;
    this.socket.disconnect();
    clearTimeout(this.retryTimer);
    clearTimeout(this.resyncTimer);
    this.feed = Promise.resolve(); // what is still in it notices that nobody is signed in
    this.synced = false;
    this.catchingUp = false;
    this.encryption.stop();
    this.viewingChatId = undefined;
    this.chats.reset();
    this.messages.clear();
    this.outbox.reset();
    this.drafts.reset();
    this.onlineIds.set(new Set());
    this.lastSeen.set(new Map());
    this.blocked.set(null);
    this.settings.set(null);
    this.settingsFailed.set(false);
    this.db.close();
  }

  /** Signing out also removes this account's data from the device. */
  async signOut() {
    const id = this.me?.Id;
    this.stop();
    this.prefs.clear();
    if (id !== undefined) {
      await this.db.destroy(id);
      await this.encryption.forget();
    }
  }

  // ---- Chats ---------------------------------------------------------------------------------

  /**
   * Pins, archives, mutes, marks read or unread, clears, deletes or accepts chats (`chat.state`).
   * Returns null when it worked, or the reason it didn't, to show as is.
   */
  async changeState(chatIds: number[], change: ChatStateChange): Promise<string | null> {
    const result = await this.socket.request<{ results: ChatStateResult[] }>('chat.state', {
      chatIds,
      ...change,
    });
    if (!result.ok) {
      return result.error === 'offline' ? OFFLINE : result.error;
    }
    for (const { chatId, me, unreadCount } of result.results) {
      this.applyState(chatId, me, unreadCount);
    }
    if ('archive' in change || 'pin' in change || 'delete' in change || 'accept' in change) {
      void this.loadFolders();
    }
    return null;
  }

  /**
   * Puts the pinned chats in this order (`chat.pins`), at once on screen. If the server refuses,
   * the old order comes back and the reason is returned.
   */
  async reorderPins(chatIds: number[]): Promise<string | null> {
    const before = this.chats
      .mainChats()
      .filter((chat) => !!chat.me.pinnedAt)
      .map((chat) => chat.id);
    this.chats.applyPinOrder(chatIds);
    const result = await this.socket.request<{ results: ChatStateResult[] }>('chat.pins', {
      chatIds,
    });
    if (!result.ok) {
      this.chats.applyPinOrder(before);
      return result.error === 'offline'
        ? OFFLINE
        : result.error;
    }
    for (const { chatId, me, unreadCount } of result.results) {
      this.applyState(chatId, me, unreadCount);
    }
    return null;
  }

  /**
   * Deletes messages for me or for everyone (`message.delete`). Returns null when it worked, or
   * the reason it didn't. Deleting for me disappears at once; for everyone, the update that
   * comes back turns them into tombstones on every device.
   */
  async deleteMessages(chatId: number, messageIds: number[], scope: 'me' | 'all'): Promise<string | null> {
    const result = await this.socket.request('message.delete', { messageIds, scope });
    if (!result.ok) {
      return result.error === 'offline'
        ? OFFLINE
        : result.error;
    }
    if (scope === 'me') {
      this.applyHidden(chatId, messageIds);
    }
    return null;
  }

  /** True when this chat is on screen in a visible tab: nothing to notify about. */
  isLookingAt(chatId: number): boolean {
    return this.viewingChatId === chatId && document.visibilityState === 'visible';
  }

  /** Changes settings, for every device. Returns the reason it failed, or null. */
  async updateSettings(change: Partial<Settings>): Promise<string | null> {
    const result = await this.socket.request<{ settings: Settings }>('settings.update', change);
    if (!result.ok) {
      return result.error === 'offline'
        ? OFFLINE
        : result.error;
    }
    this.applySettings(result.settings);
    return null;
  }

  /** Edits your own message (`message.edit`). Returns null, or why it couldn't be edited. */
  async editMessage(old: ChatMessage, text: string): Promise<string | null> {
    const chat = this.chats.get(old.chatId);
    if (!chat) {
      return "Couldn't save the change. Try again."; // it may be encrypted: never send plain words on a guess
    }
    let result: Ack<{ message: ChatMessage }>;
    try {
      result = await this.transmit('message.edit', chat, { messageId: old.id }, { text }, () =>
        this.encryption.sealEdit(chat, old, text),
      );
    } catch (error) {
      return error instanceof CantSend ? error.message : "Couldn't save the change. Try again.";
    }
    if (!result.ok) {
      return result.error === 'offline' ? OFFLINE : result.error;
    }
    const [message] = await this.encryption.reveal([result.message]);
    this.messages.replace(message);
    this.chats.applyChanged(message);
    return null;
  }

  /**
   * Sets your reaction to a message, or takes it away with null (`message.react`). It shows when the
   * update comes back. Returns null, or why it didn't work.
   */
  async react(messageId: number, emoji: string | null): Promise<string | null> {
    const result = await this.socket.request('message.react', { messageId, emoji });
    if (result.ok) {
      return null;
    }
    return result.error === 'offline'
      ? "You're offline. Try again when the connection is back."
      : result.error;
  }

  /** Saves messages for later, or takes them back (`message.save`). Returns null, or why it didn't work. */
  async saveMessages(messageIds: number[], saved: boolean): Promise<string | null> {
    const result = await this.socket.request('message.save', { messageIds, saved });
    if (result.ok) {
      return null;
    }
    return result.error === 'offline'
      ? "You're offline. Try again when the connection is back."
      : result.error;
  }

  /** A page of your saved messages, newest save first (`saved.list`); null when it couldn't load. */
  async savedMessages(before?: number) {
    const result = await this.socket.request<{ saved: SavedMessage[]; chats: Chat[]; next: number | null }>(
      'saved.list',
      before ? { before } : {},
    );
    if (!result.ok) {
      return null;
    }
    const chats = await this.encryption.revealChats(result.chats);
    const encrypted = new Set(chats.filter((chat) => chat.mls).map((chat) => chat.id));
    const saved = await Promise.all(
      result.saved.map(async (entry) => {
        // The chat may be one this device doesn't hold, so say whether it's encrypted.
        const [message] = await this.encryption.reveal([entry.message], {
          encrypted: encrypted.has(entry.message.chatId),
        });
        return { ...entry, message };
      }),
    );
    return { saved, chats, next: result.next };
  }

  /** Who your message reached and read it (`message.info`); a string is why it couldn't load. */
  async messageInfo(
    messageId: number,
  ): Promise<{ entries: MessageInfoEntry[]; readCount: number } | string> {
    const result = await this.socket.request<{ entries: MessageInfoEntry[]; readCount: number }>(
      'message.info',
      { messageId },
    );
    if (!result.ok) {
      return result.error === 'offline' ? "You're offline. Info shows when the connection is back." : result.error;
    }
    return { entries: result.entries, readCount: result.readCount };
  }

  /** A send the server refused: try it again. */
  retrySend(clientMessageId: string) {
    this.outbox.retry(clientMessageId);
    void this.flushOutbox();
  }

  /** A send the server refused: drop it. */
  discardSend(clientMessageId: string) {
    this.outbox.remove(clientMessageId);
  }

  /** The folder rows' numbers, and the requests themselves when this device has none yet. */
  async loadFolders() {
    const result = await this.socket.request<{
      archived: { count: number; unread: number };
      requests: { count: number };
    }>('chats.folders');
    if (!result.ok) {
      return;
    }
    this.chats.folders.set({ archived: result.archived, requests: result.requests });
    if (this.chats.nextRequests() === undefined) {
      await this.loadRequests();
    }
  }

  /** The Message requests folder: its first page, then older ones. False when it couldn't load. */
  async loadRequests(more = false): Promise<boolean> {
    const before = more ? this.chats.nextRequests() : undefined;
    if (more && !before) {
      return true;
    }
    const page = await this.socket.request<{ chats: Chat[]; next: ChatCursor | null }>(
      'chats.list',
      { folder: 'requests', ...(before ? { before } : {}) },
    );
    if (page.ok) {
      this.chats.appendRequests(await this.encryption.revealChats(page.chats), page.next);
      this.reportUndelivered(page.chats);
    }
    return page.ok;
  }

  // ---- Blocking ------------------------------------------------------------------------------

  /** Everyone you blocked (`blocks.list`). False when it couldn't load. */
  async loadBlocked(): Promise<boolean> {
    const result = await this.socket.request<{ blocked: IUser[] }>('blocks.list');
    if (result.ok) {
      this.blocked.set(result.blocked);
      // You no longer hear when they leave, so an old "online" would stay forever.
      this.onlineIds.update((set) => new Set([...set].filter((id) => !this.blockedIds().has(id))));
    }
    return result.ok;
  }

  /**
   * Blocks or unblocks someone. A request from them goes at the same time; the chat follows as a
   * `chat.state` update. Returns null when it worked, or the reason it didn't.
   */
  async setBlocked(userId: number, on: boolean): Promise<string | null> {
    const result = await this.socket.request(on ? 'user.block' : 'user.unblock', { userId });
    if (!result.ok) {
      return result.error === 'offline'
        ? OFFLINE
        : result.error;
    }
    await this.loadBlocked();
    return null;
  }

  // ---- Presence ------------------------------------------------------------------------------

  /** Tells the server who is on screen now, and learns how the new ones are. */
  private async syncWatches() {
    if (this.connection() !== 'online') {
      return; // `onHello` does it
    }
    // The newest are what was opened last, so they matter most.
    const wanted = new Set(this.watches.ids().slice(-MAX_WATCHED));
    const gone = [...this.watched].filter((id) => !wanted.has(id));
    const added = [...wanted].filter((id) => !this.watched.has(id));
    if (gone.length > 0) {
      gone.forEach((id) => this.watched.delete(id));
      // What we knew goes out of date from here on.
      this.setPresence(gone, []);
      void this.socket.request('presence.unwatch', { userIds: gone });
    }
    if (added.length > 0) {
      added.forEach((id) => this.watched.add(id));
      const result = await this.socket.request<{ presence: Presence[] }>('presence.watch', { userIds: added });
      const still = added.filter((id) => this.watched.has(id));
      if (result.ok) {
        this.setPresence(still, result.presence);
      } else {
        still.forEach((id) => this.watched.delete(id)); // asked again with the next change
      }
    }
  }

  /** Whose presence you may see changed: asks about everyone on screen again. */
  private rewatch() {
    this.watched.clear();
    void this.syncWatches();
  }

  /** What is known about these people now; those missing from `presence` don't share it. */
  private setPresence(userIds: number[], presence: Presence[]) {
    const known = new Map(presence.map((p) => [p.userId, p]));
    const online = new Set(this.onlineIds());
    const lastSeen = new Map(this.lastSeen());
    for (const id of userIds) {
      const now = known.get(id);
      online.delete(id);
      lastSeen.delete(id);
      if (now?.online) {
        online.add(id);
      } else if (now?.lastSeenAt) {
        lastSeen.set(id, now.lastSeenAt);
      }
    }
    this.onlineIds.set(online);
    this.lastSeen.set(lastSeen);
  }

  /** The Archived folder: its first page when opened, then older pages on request. */
  async loadArchived(more = false) {
    const before = more ? this.chats.nextArchived() : undefined;
    if (more && !before) {
      return;
    }
    const page = await this.socket.request<{ chats: Chat[]; next: ChatCursor | null }>(
      'chats.list',
      { folder: 'archived', ...(before ? { before } : {}) },
    );
    if (page.ok) {
      this.chats.appendArchived(await this.encryption.revealChats(page.chats), page.next);
    }
  }

  async loadMoreChats() {
    const before = this.chats.next();
    if (!before) {
      return;
    }
    const page = await this.socket.request<{ chats: Chat[]; next: ChatCursor | null }>(
      'chats.list',
      { before },
    );
    if (page.ok) {
      this.chats.append(await this.encryption.revealChats(page.chats), page.next);
    }
  }

  /** The direct chat with a person, or null when none exists yet (open a draft). */
  async findDirect(userId: number): Promise<{ partner: IUser; chat: Chat | null } | null> {
    const known = this.chats.directWith(userId);
    if (known) {
      return { partner: known.members.find((m) => m.Id === userId)!, chat: known };
    }
    const result = await this.socket.request<{ partner: IUser; chat: Chat | null }>(
      'direct.open',
      { userId },
    );
    if (!result.ok) {
      this.reportFailure(result.error, "Couldn't open that chat.");
      return null;
    }
    if (!result.chat) {
      return { partner: result.partner, chat: null };
    }
    const [chat] = await this.encryption.revealChats([result.chat]);
    this.chats.upsert([chat]);
    return { partner: result.partner, chat };
  }

  /** Makes sure a chat is on this device, such as a group found by search but not loaded yet. */
  async ensureChat(chatId: number): Promise<boolean> {
    if (this.chats.get(chatId)) {
      return true;
    }
    const error = await this.fetchChat(chatId, false);
    if (error) {
      this.reportFailure(error, "Couldn't open that chat.");
    }
    return !error;
  }

  async createGroup(input: { title: string; description?: string; memberIds: number[] }) {
    if (this.encryption.encryptNew()) {
      try {
        const made = await this.awaitFeed(() => this.encryption.createGroup(input));
        if (made) {
          const [chat] = await this.encryption.revealChats([made]);
          this.chats.upsert([chat]);
          return chat;
        }
      } catch (error) {
        this.reportFailure(error instanceof CantSend ? error.message : 'offline', "Couldn't create the group.");
        return null;
      }
    }
    const result = await this.socket.request<{ chat: Chat }>('group.create', input);
    if (!result.ok) {
      this.reportFailure(result.error, "Couldn't create the group.");
      return null;
    }
    this.chats.upsert([result.chat]);
    return result.chat;
  }

  /** A `group.*` change. Returns null when it worked, or the reason it didn't. */
  async group(event: string, data: { chatId: number } & Record<string, unknown>): Promise<string | null> {
    const result = await this.socket.request(`group.${event}`, data);
    if (result.ok) {
      return null;
    }
    return result.error === 'offline'
      ? OFFLINE
      : result.error;
  }

  // ---- Messages ------------------------------------------------------------------------------

  /** The chat pane opened a chat: show the cache, then the server's latest page. */
  async openChat(chatId: number) {
    this.viewingChatId = chatId;
    this.read.next(chatId);
    await this.messages.restore(chatId);
    await this.refreshOpenChat();
  }

  closeChat(chatId: number) {
    if (this.viewingChatId === chatId) {
      this.viewingChatId = undefined;
      void this.socket.request('chat.close');
    }
  }

  async loadOlder(chatId: number) {
    const oldest = this.messages.history(chatId)?.messages[0]?.id;
    const page = await this.socket.request<{ messages: ChatMessage[]; hasMore: boolean }>(
      'messages.page',
      { chatId, before: oldest },
    );
    if (page.ok) {
      this.messages.applyOlder(chatId, await this.encryption.reveal(page.messages), page.hasMore);
    }
    return page.ok;
  }

  /**
   * Queues a message. `toUserId` sends the first message to a person, creating the chat; `replyTo`
   * quotes a message in the same chat.
   */
  send(
    target: { chatId: number } | { toUserId: number },
    text: string,
    replyTo?: { id: number; senderId: number | null; excerpt: string | null },
  ) {
    this.outbox.add({
      clientMessageId: crypto.randomUUID(),
      ...target,
      text,
      createdAt: new Date().toISOString(),
      ...(replyTo ? { replyToMessageId: replyTo.id, replyTo } : {}),
    });
    void this.flushOutbox();
  }

  /** Marks the chat read up to its newest message (when it's on screen and the tab is visible). */
  markRead(chatId: number) {
    this.read.next(chatId);
    const chat = this.chats.get(chatId);
    const newest = this.messages.history(chatId)?.messages.at(-1)?.id ?? chat?.lastMessage?.id;
    // Reading a request tells its sender nothing, and isn't recorded until you accept.
    if (!chat || newest === undefined || isRequest(chat)) {
      return;
    }
    if (chat.unreadCount === 0 && chat.me.lastReadMessageId >= newest && !chat.me.markedUnread) {
      return;
    }
    this.chats.markReadLocally(chatId, newest);
    void this.socket.request('chat.read', { chatId, upTo: newest });
  }

  sendTyping(chatId: number) {
    this.socket.emit('typing', { chatId });
  }

  // ---- Sync ----------------------------------------------------------------------------------

  private async onHello(hello: Hello) {
    if (hello.protocol !== PROTOCOL_VERSION) {
      this.notices.next({
        kind: 'error',
        text: 'Huginn was updated. Reload the page to keep chatting.',
      });
    }
    clearTimeout(this.resyncTimer);
    this.encryption.disconnected();
    this.encryption.encryptNew.set(!!hello.encryption);
    await this.inFeed(() => this.catchUp(hello.seq));
    this.connection.set('online');
    this.rewatch(); // the server starts every connection with nobody
    this.reportUndelivered();
    void this.loadSettings();
    void this.loadFolders();
    void this.loadBlocked();
    if (hello.encryption !== undefined) {
      // Plain chats don't wait for this. An encrypted message does, because it comes after it.
      void this.inFeed(() => this.encryption.settle(() => this.catchUp()));
    }
    void this.flushOutbox();
    await this.refreshOpenChat();
  }

  /**
   * Runs `work` once everything before it is done, unless this person has signed out by then. If it
   * fails, the connection or the disk is in trouble: the updates are gone through again later.
   */
  private inFeed(work: () => Promise<void>): Promise<void> {
    const me = this.me;
    const run = this.feed.then(async () => {
      if (!me || this.me?.Id !== me.Id) {
        return;
      }
      try {
        await work();
      } catch (error) {
        console.warn('Updates will be tried again', error);
        clearTimeout(this.resyncTimer);
        this.resyncTimer = setTimeout(() => void this.inFeed(() => this.catchUp()), RESYNC_MS);
      }
    });
    this.feed = run;
    return run;
  }

  private async onUpdate(update: Update) {
    if (update.seq > this.seq + 1) {
      // Missed something in between: this fetches it, and this update with it.
      await this.catchUp();
    }
    if (update.seq === this.seq + 1) {
      await this.process(update, true);
    }
  }

  /** Works through one update, the next in line. */
  private async process(update: Update, live: boolean) {
    const me = this.me;
    if (update.type !== 'receipt' && update.type !== 'chat.state') {
      await this.encryption.prepare(update);
      update = await this.encryption.revealUpdate(update);
      if (this.me?.Id !== me?.Id) {
        return; // signed out meanwhile
      }
    }
    this.apply(update, live);
    this.setSeq(update.seq);
    this.applied.next(update);
  }

  /** Brings this device up to date. Only from the feed. Throws when it has to be tried again. */
  private async catchUp(serverSeq?: number) {
    const me = this.me;
    this.catchingUp = true;
    try {
      await this.runCatchUp(serverSeq);
    } finally {
      if (this.me === me) {
        this.catchingUp = false;
      }
    }
    void this.flushOutbox(); // sends wait while catching up
  }

  private async runCatchUp(serverSeq?: number) {
    const me = this.me;
    // Behind what we have means the server was restored from a backup: start over.
    if (!this.synced || (serverSeq !== undefined && serverSeq < this.seq)) {
      await this.reload(serverSeq);
      return;
    }
    const from = await this.encryption.recoverFrom();
    if (from !== null) {
      this.setSeq(Math.min(this.seq, from - 1));
      await this.db.forgetSkippedSeq();
    }
    for (;;) {
      const result = await this.socket.request<{
        updates: Update[];
        seq: number;
        hasMore: boolean;
        reset: boolean;
      }>('sync', { sinceSeq: this.seq });
      if (this.me !== me) {
        return;
      }
      if (!result.ok) {
        return this.noAnswer();
      }
      if (result.reset) {
        await this.reload(result.seq);
        if (this.connection() === 'online') {
          void this.refreshOpenChat(); // its messages went with the old state; `onHello` does this too
        }
        return;
      }
      for (const update of result.updates) {
        if (update.seq > this.seq) {
          await this.process(update, false);
        }
        if (this.me !== me) {
          return;
        }
      }
      if (!result.hasMore) {
        return;
      }
    }
  }

  /** Offline, connecting again is the next try. Otherwise the feed tries again after a while. */
  private noAnswer() {
    if (this.socket.ioSocket.connected) {
      throw new Error("The server didn't answer");
    }
  }

  /** Starts from the server's current state: the chat list, from sequence `serverSeq` on. */
  private async reload(serverSeq?: number) {
    const me = this.me;
    let seq = serverSeq;
    if (seq === undefined) {
      // Asking for updates after "everything" returns none, plus the current sequence number.
      const current = await this.socket.request<{ seq: number }>('sync', {
        sinceSeq: Number.MAX_SAFE_INTEGER,
      });
      seq = current.ok ? current.seq : undefined;
    }
    const page = await this.socket.request<{ chats: Chat[]; next: ChatCursor | null }>(
      'chats.list',
    );
    if (this.me !== me) {
      return;
    }
    if (!page.ok) {
      return this.noAnswer();
    }
    const chats = await this.encryption.revealChats(page.chats);
    if (this.me !== me) {
      return;
    }
    this.messages.clear();
    this.chats.replace(chats, page.next);
    if (seq !== undefined) {
      await this.encryption.startedAt(seq);
      this.setSeq(seq);
      this.synced = true;
    }
  }

  private apply(update: Update, live: boolean) {
    switch (update.type) {
      case 'chat.new': {
        const chat = update.data.chat;
        const isNew = !this.chats.get(chat.id);
        this.chats.upsert([chat], { fresh: live && isNew });
        this.outboxFollows(chat);
        if (isRequest(chat)) {
          void this.loadFolders();
        }
        if (live && isNew && chat.kind === 'group' && chat.me.role !== 'owner') {
          this.notices.next({ kind: 'info', text: `You were added to the group “${chat.title}”.` });
        }
        return;
      }
      case 'chat.removed': {
        const { chatId } = update.data;
        this.chats.remove(chatId);
        this.messages.clearUpTo(chatId, Number.MAX_SAFE_INTEGER);
        // Nothing on screen could retry or delete these any more.
        this.outbox
          .entries()
          .filter((e) => e.chatId === chatId)
          .forEach((e) => this.outbox.remove(e.clientMessageId));
        this.read.next(chatId);
        return;
      }
      case 'message.new': {
        const message = update.data.message;
        this.messages.add(message);
        const mine = message.sender?.Id === this.me?.Id;
        if (mine && message.clientMessageId) {
          this.outbox.remove(message.clientMessageId); // stored: its acknowledgement is on the way
        }
        if (!mine) {
          this.queueDelivered(message.chatId, message.id);
        }
        const looking = this.viewingChatId === message.chatId && document.visibilityState === 'visible';
        const known = this.chats.get(message.chatId);
        const waiting = !!known && isRequest(known);
        // Requests, and lines like "Maya added Bob", have no unread count: they don't call for attention.
        if (!this.chats.applyMessage(message, mine ? 'own' : !!message.sender && !looking && !waiting)) {
          void this.fetchChat(message.chatId);
        }
        if (known?.me.archivedAt || waiting) {
          void this.loadFolders();
        }
        if (looking && !mine) {
          this.markRead(message.chatId);
        }
        if (mine) {
          this.read.next(message.chatId);
        }
        return;
      }
      case 'receipt': {
        const { chatId, ...receipts } = update.data;
        this.chats.applyReceipts(chatId, receipts);
        return;
      }
      case 'message.edited':
      case 'message.deleted': {
        const { message } = update.data;
        this.messages.replace(message);
        this.chats.applyChanged(message);
        const chat = this.chats.get(message.chatId);
        if (message.deleted && chat?.unreadCount === 0 && !chat.me.markedUnread) {
          this.read.next(message.chatId);
        }
        return;
      }
      case 'mls.welcome':
      case 'mls.commit':
        return; // `Encryption` has done what they ask for
      case 'message.reactions': {
        const { chatId, messageId, reactions } = update.data;
        this.messages.setReactions(chatId, messageId, reactions);
        return;
      }
      case 'message.saved': {
        const { chatId, messageIds, saved } = update.data;
        this.messages.setSaved(chatId, messageIds, saved);
        return;
      }
      case 'message.hidden': {
        this.applyHidden(update.data.chatId, update.data.messageIds);
        return;
      }
      case 'chat.state': {
        const { chatId, me, unreadCount } = update.data;
        const before = this.chats.get(chatId)?.me;
        this.applyState(chatId, me, unreadCount);
        const folder = (state?: MyChatState) => !!state?.archivedAt || state?.status === 'request';
        if (live && (folder(before) || folder(me))) {
          void this.loadFolders();
        }
        if (live && !!before?.blocked !== !!me.blocked) {
          void this.loadBlocked();
        }
        return;
      }
    }
  }

  /** Your state in a chat, from an acknowledgement or an update. Clearing drops the history. */
  private applyState(chatId: number, me: MyChatState, unreadCount: number) {
    const before = this.chats.get(chatId)?.me;
    this.chats.applyState(chatId, me, unreadCount);
    if (unreadCount === 0 && !me.markedUnread) {
      this.read.next(chatId);
    }
    if (me.clearedBeforeMessageId > (before?.clearedBeforeMessageId ?? 0)) {
      this.messages.clearUpTo(chatId, me.clearedBeforeMessageId);
    }
    if (before?.status === 'request' && me.status === 'active') {
      this.onAccepted(chatId);
    }
  }

  /** Only now can this device hear typing, and tell the sender what was read. */
  private onAccepted(chatId: number) {
    if (this.viewingChatId === chatId) {
      void this.refreshOpenChat();
    }
  }

  /** Messages deleted for me: off this device, and a hidden preview is fetched again. */
  private applyHidden(chatId: number, messageIds: number[]) {
    this.messages.remove(chatId, messageIds);
    const last = this.chats.get(chatId)?.lastMessage?.id;
    if (last !== undefined && messageIds.includes(last)) {
      void this.fetchChat(chatId, false);
    }
  }

  async loadSettings() {
    this.settingsFailed.set(false);
    const result = await this.socket.request<{ settings: Settings }>('settings.get');
    if (result.ok) {
      this.applySettings(result.settings);
    } else {
      this.settingsFailed.set(true);
    }
  }

  private applySettings(settings: Settings) {
    this.settings.set(settings);
    this.notificationSettings.set(settings);
    this.prefs.apply(settings);
  }

  /** Messages from others reached this device: say so, one request per chat per batch. */
  private queueDelivered(chatId: number, messageId: number) {
    this.deliveredQueue.set(chatId, Math.max(this.deliveredQueue.get(chatId) ?? 0, messageId));
    this.deliveredTimer ??= setTimeout(() => {
      this.deliveredTimer = undefined;
      const batch = [...this.deliveredQueue];
      this.deliveredQueue.clear();
      for (const [id, upTo] of batch) {
        void this.socket.request('chat.delivered', { chatId: id, upTo });
      }
    }, DELIVERED_BATCH_MS);
  }

  /** After a reload or reconnect: chats whose newest message from others isn't reported yet. */
  private reportUndelivered(chats = this.chats.chats()) {
    for (const chat of chats) {
      const last = chat.lastMessage;
      if (last && last.sender?.Id !== this.me?.Id && last.id > chat.me.lastDeliveredMessageId) {
        this.queueDelivered(chat.id, last.id);
      }
    }
  }

  private setSeq(seq: number) {
    this.seq = seq;
    void this.db.setSeq(seq);
  }

  /** A chat this device didn't know about (for example, missed while offline). */
  private async fetchChat(chatId: number, fresh = true): Promise<string | null> {
    const result = await this.socket.request<{ chat: Chat }>('chat.get', { chatId });
    if (result.ok) {
      const [chat] = await this.encryption.revealChats([result.chat]);
      this.chats.upsert([chat], { fresh });
      this.outboxFollows(chat);
    }
    return result.ok ? null : result.error;
  }

  /** Re-requests the open chat's newest page (and rejoins its channel after a reconnect). */
  private async refreshOpenChat() {
    const chatId = this.viewingChatId;
    if (chatId === undefined || this.connection() === 'offline') {
      return;
    }
    const page = await this.socket.request<{ messages: ChatMessage[]; hasMore: boolean }>(
      'chat.open',
      { chatId },
    );
    const messages = page.ok ? await this.encryption.reveal(page.messages) : [];
    if (page.ok && this.viewingChatId === chatId) {
      this.messages.applyLatest(chatId, messages, page.hasMore);
      if (document.visibilityState === 'visible') {
        this.markRead(chatId);
      }
    }
  }

  // ---- Outbox --------------------------------------------------------------------------------

  /** Sends queued messages one at a time, oldest first, so they're stored in order. */
  private async flushOutbox() {
    // Until it's online, `onHello` is still catching up, and does this when it's done.
    if (this.flushing || this.catchingUp || this.connection() !== 'online' || !this.socket.ioSocket.connected) {
      return;
    }
    this.flushing = true;
    clearTimeout(this.retryTimer);
    try {
      for (;;) {
        const entry = this.outbox.next();
        if (!entry || !this.me) {
          return;
        }
        let result: Ack<{ message: ChatMessage; chatId: number }>;
        try {
          if (await this.startsEncrypted(entry)) {
            continue; // the entry goes to the new chat now
          }
          result = await this.sendEntry(entry);
        } catch (error) {
          if (error instanceof CantSend) {
            this.outbox.fail(entry.clientMessageId, error.message);
            continue;
          }
          console.warn('A message will be sent again', error);
          result = { ok: false, error: 'offline' };
        }
        if (!result.ok && result.error === 'offline') {
          this.retryTimer = setTimeout(() => void this.flushOutbox(), RETRY_MS);
          return;
        }
        if (!result.ok) {
          // Refused (blocked, removed, too long…): it stays, marked failed, for Retry or Delete.
          this.outbox.fail(entry.clientMessageId, result.error);
          continue;
        }
        const [message] = await this.encryption.reveal([result.message]);
        this.outbox.remove(entry.clientMessageId);
        if (entry.toUserId !== undefined) {
          this.outbox.attachToChat(entry.toUserId, result.chatId);
          if (!this.chats.get(result.chatId)) {
            await this.fetchChat(result.chatId);
          }
        }
        this.messages.add(message);
        this.chats.applyMessage(message, 'own');
      }
    } finally {
      this.flushing = false;
    }
  }

  /** A first message to someone: makes an encrypted chat for it, if that's how new ones are. */
  private async startsEncrypted(entry: OutboxEntry): Promise<boolean> {
    const { toUserId } = entry;
    if (toUserId === undefined) {
      return false;
    }
    const encrypted = this.chats.encryptedWith(toUserId, toUserId === this.me?.Id);
    if (encrypted) {
      this.outbox.attachToChat(toUserId, encrypted.id); // also once new chats aren't encrypted any more
      return true;
    }
    if (!this.encryption.encryptNew()) {
      return false;
    }
    const known = toUserId === this.me?.Id ? this.chats.selfChat() : this.chats.directWith(toUserId);
    const made = known ?? (await this.awaitFeed(() => this.encryption.create(toUserId)));
    if (!made) {
      return false; // they have no keys: a plain chat, which says so
    }
    if (!known) {
      this.chats.upsert(await this.encryption.revealChats([made]));
    }
    this.outbox.attachToChat(toUserId, made.id);
    return true;
  }

  private async sendEntry(entry: OutboxEntry): Promise<Ack<{ message: ChatMessage; chatId: number }>> {
    const { text, chatId } = entry;
    if (chatId !== undefined && !this.chats.get(chatId)) {
      // Whether it must be encrypted has to be known first.
      const error = await this.fetchChat(chatId, false);
      if (error) {
        return { ok: false, error };
      }
    }
    const chat = chatId === undefined ? undefined : this.chats.get(chatId);
    if (chatId !== undefined && !chat) {
      return { ok: false, error: 'offline' };
    }
    const { clientMessageId, toUserId, replyToMessageId } = entry;
    return this.transmit('message.send', chat, { clientMessageId, chatId, toUserId, replyToMessageId }, { text }, () =>
      this.encryption.seal(chat!, entry),
    );
  }

  /** Sends text the way `chat` needs it: encrypted for whoever is in it now, or plain. */
  private async transmit<T extends object>(
    event: string,
    chat: Chat | undefined,
    data: object,
    text: { text: string },
    seal: () => Promise<Sealed>,
  ): Promise<Ack<T>> {
    if (!chat?.mls) {
      return this.socket.request<T>(event, { ...data, ...text });
    }
    for (let i = 0; i < SEND_TRIES; i++) {
      try {
        const sealed = await this.awaitFeed(seal);
        const result = await this.socket.request<T>(event, { ...data, ...sealed });
        if (result.ok || (result.code !== 'epoch' && result.code !== 'members')) {
          return result;
        }
      } catch (error) {
        if (!(error instanceof Behind)) {
          throw error;
        }
      }
      this.encryption.outOfLine(chat.id);
      // The keys changed meanwhile: catch up with that, and encrypt again.
      await this.awaitFeed(() => this.encryption.settle(() => this.catchUp()));
    }
    throw new Error("Couldn't encrypt this message");
  }

  /** Like `inFeed`, for work whose result or error goes to whoever asked. */
  private awaitFeed<T>(work: () => Promise<T>): Promise<T> {
    const run = this.feed.then(work);
    this.feed = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * What a notification says about an encrypted message, worded like the server's previews. Null if
   * it can't be read, or that takes too long.
   */
  async previewOf({ chatId, messageId }: Notice, within: number): Promise<string | null> {
    const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), within));
    // Its update came before the notification, so it's in the feed or done.
    const words = this.feed.then(async () => {
      const message = await this.db.getMessage(messageId);
      if (!message?.text || message.deleted) {
        return null;
      }
      const text = message.text.slice(0, PREVIEW_LENGTH);
      const group = this.chats.get(chatId)?.kind === 'group';
      return group ? `${message.sender?.displayName || message.sender?.username}: ${text}` : text;
    });
    return Promise.race([words, late]);
  }

  /** Once a draft's chat exists, queued messages to that person go to the chat. */
  private outboxFollows(chat: Chat) {
    const target = chat.kind === 'self' ? this.me : chat.kind === 'direct' ? chat.members.find((m) => m.Id !== this.me?.Id) : undefined;
    if (target?.Id !== undefined) {
      this.outbox.attachToChat(target.Id, chat.id);
    }
  }


  private onUserUpdated(user: IUser) {
    if (user.Id === this.me?.Id) {
      this.me = { ...this.me, ...user };
    }
    this.chats.applyUser(user);
    this.messages.applyUser(user);
    this.userUpdated.next(user);
  }

  private reportFailure(error: string, fallback: string) {
    this.notices.next({
      kind: 'error',
      text: error === 'offline' ? `${fallback} You're offline; try again when you're back.` : error,
    });
  }
}
