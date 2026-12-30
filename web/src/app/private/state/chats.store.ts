import { Injectable, computed, inject, signal } from '@angular/core';
import { Chat, ChatCursor, ChatMessage, MyChatState } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import {
  byActivity,
  byListOrder,
  isHidden,
  isMuted,
  isRequest,
  isUnreadable,
  keepWords,
  withUpdatedUser,
} from '../helpers/chat-display';
import { LocalDb } from './local-db';

/** How long a chat that arrived live keeps its highlight. */
const FRESH_MS = 2400;
const NO_FOLDERS = { archived: { count: 0, unread: 0 }, requests: { count: 0 } };

/** The signed-in person's chats, kept current by the sync engine. */
@Injectable({ providedIn: 'root' })
export class ChatsStore {
  private readonly db = inject(LocalDb);
  private readonly byId = signal(new Map<number, Chat>());

  /** False until the cache or the server has answered once. */
  readonly loaded = signal(false);
  /** Where the next page of older chats starts, when the server has more. */
  readonly next = signal<ChatCursor | null>(null);
  /** The same for the Archived folder; `undefined` until it's first opened. */
  readonly nextArchived = signal<ChatCursor | null | undefined>(undefined);
  /** The same for Message requests. */
  readonly nextRequests = signal<ChatCursor | null | undefined>(undefined);
  /** The server's numbers for the folder rows above the list. */
  readonly folders = signal(NO_FOLDERS);
  /** Chats that arrived live this session, highlighted briefly. */
  readonly fresh = signal(new Set<number>());

  /** Deleted chats stay on the device, out of sight, so a new message can bring them back. */
  private readonly visible = computed(() =>
    [...this.byId().values()].filter((chat) => !isHidden(chat)).sort(byActivity),
  );
  /**
   * Every chat in your lists, archived included (search and contacts use these). Message requests
   * aren't yours until you accept them.
   */
  readonly chats = computed(() => this.visible().filter((chat) => !isRequest(chat)));
  readonly requestChats = computed(() =>
    this.visible().filter((chat) => isRequest(chat) && !chat.me.blocked),
  );
  /** Exact once every request is on the device; until then, at least what the server counted. */
  readonly requestCount = computed(() =>
    this.nextRequests() === null
      ? this.requestChats().length
      : Math.max(this.folders().requests.count, this.requestChats().length),
  );
  private readonly requestsSeen = signal(0);
  /** A request, or another message in one, arrived since you last opened the folder here. */
  readonly hasNewRequests = computed(() => newestMessage(this.requestChats()) > this.requestsSeen());
  /** The main list: not archived; pinned first. */
  readonly mainChats = computed(() =>
    this.chats()
      .filter((chat) => !chat.me.archivedAt)
      .sort(byListOrder),
  );
  readonly archivedChats = computed(() => this.chats().filter((chat) => !!chat.me.archivedAt));
  readonly pinnedCount = computed(() => this.mainChats().filter((chat) => !!chat.me.pinnedAt).length);
  /** For the tab title: archived and muted chats don't call for attention. */
  readonly totalUnread = computed(() =>
    this.mainChats()
      .filter((chat) => !isMuted(chat))
      .reduce((sum, chat) => sum + chat.unreadCount, 0),
  );

  get(chatId: number): Chat | undefined {
    return this.byId().get(chatId);
  }

  /** Your Notes to self, once it exists (and while it isn't deleted). */
  readonly selfChat = computed(() => this.chats().find((chat) => chat.kind === 'self'));

  directWith(userId: number): Chat | undefined {
    return this.visible().find(
      (chat) => chat.kind === 'direct' && chat.members.some((m) => m.Id === userId),
    );
  }

  /** Your encrypted chat with someone (or your notes), also when you deleted it from your list. */
  encryptedWith(userId: number, self: boolean): Chat | undefined {
    return [...this.byId().values()].find(
      (chat) =>
        !!chat.mls &&
        (self ? chat.kind === 'self' : chat.kind === 'direct' && chat.members.some((m) => m.Id === userId)),
    );
  }

  /** Cached chats, shown before the server answers. */
  restore(chats: Chat[], requestsSeen: number, next: ChatCursor | null, synced: boolean) {
    this.next.set(next);
    this.requestsSeen.set(requestsSeen);
    this.byId.set(new Map(chats.map((chat) => [chat.id, chat])));
    this.loaded.set(synced || chats.length > 0);
  }

  /** A full reload from the server (first sign-in on this device, or too far behind). */
  replace(chats: Chat[], next: ChatCursor | null) {
    this.byId.set(new Map(chats.map((chat) => [chat.id, chat])));
    this.setNext(next);
    this.nextArchived.set(undefined);
    this.nextRequests.set(undefined);
    this.loaded.set(true);
    void this.db.replaceChats(chats);
  }

  upsert(chats: Chat[], options: { fresh?: boolean } = {}) {
    this.put(
      chats.map((chat) => {
        const last = chat.lastMessage;
        return last ? { ...chat, lastMessage: keepWords(last, this.get(chat.id)?.lastMessage) } : chat;
      }),
      options,
    );
  }

  private put(chats: Chat[], options: { fresh?: boolean } = {}) {
    if (chats.length === 0) {
      return;
    }
    this.byId.update((map) => {
      const copy = new Map(map);
      chats.forEach((chat) => copy.set(chat.id, chat));
      return copy;
    });
    if (options.fresh) {
      this.markFresh(chats.map((chat) => chat.id));
    }
    void this.db.putChats(chats);
  }

  remove(chatId: number) {
    this.byId.update((map) => {
      const copy = new Map(map);
      copy.delete(chatId);
      return copy;
    });
    void this.db.deleteChat(chatId);
  }

  /** Adds an older page of chats from `chats.list`. */
  append(chats: Chat[], next: ChatCursor | null) {
    this.upsert(chats);
    this.setNext(next);
  }

  /** Kept on the device: after a reload, the cached list still has older chats to load. */
  private setNext(next: ChatCursor | null) {
    this.next.set(next);
    void this.db.setChatsNext(next);
  }

  appendArchived(chats: Chat[], next: ChatCursor | null) {
    this.upsert(chats);
    this.nextArchived.set(next);
  }

  appendRequests(chats: Chat[], next: ChatCursor | null) {
    this.upsert(chats);
    this.nextRequests.set(next);
  }

  /** The Message requests folder is on screen: nothing in it is new any more. */
  markRequestsSeen() {
    const newest = newestMessage(this.requestChats());
    if (newest > this.requestsSeen()) {
      this.requestsSeen.set(newest);
      void this.db.setRequestsSeen(newest);
    }
  }

  /**
   * A new message: it becomes the chat's preview and moves the chat up. `unread` says whether it
   * counts as unread; your own message, from any device, reads everything before it (as on the
   * server). Returns false for an unknown chat.
   */
  applyMessage(message: ChatMessage, unread: boolean | 'own'): boolean {
    const chat = this.get(message.chatId);
    if (!chat) {
      return false;
    }
    const last = chat.lastMessage;
    if (last?.id === message.id && isUnreadable(last) && !isUnreadable(message)) {
      this.put([{ ...chat, lastMessage: message }]);
      return true;
    }
    if (last && last.id >= message.id) {
      return true; // already applied (the ack and the update both carry it)
    }
    this.upsert([
      {
        ...chat,
        lastMessage: message,
        lastActivityAt: message.createdAt,
        ...(unread === 'own'
          ? { unreadCount: 0, me: { ...chat.me, lastReadMessageId: message.id } }
          : { unreadCount: chat.unreadCount + (unread ? 1 : 0) }),
      },
    ]);
    return true;
  }

  /** Your own state changed. A clear point past the preview removes the preview too. */
  applyState(chatId: number, me: MyChatState, unreadCount: number) {
    const chat = this.get(chatId);
    if (chat) {
      const cleared = !!chat.lastMessage && chat.lastMessage.id <= me.clearedBeforeMessageId;
      this.upsert([{ ...chat, me, unreadCount, lastMessage: cleared ? null : chat.lastMessage }]);
    }
  }

  /** Someone's watermark moved: the ticks on your messages in this chat. */
  applyReceipts(chatId: number, receipts: Chat['receipts']) {
    const chat = this.get(chatId);
    if (chat) {
      this.upsert([{ ...chat, receipts }]);
    }
  }

  /**
   * A message edited or deleted for everyone: if it's the preview, the preview follows. One deleted
   * before you read it no longer counts as unread.
   */
  applyChanged(message: ChatMessage) {
    const chat = this.get(message.chatId);
    if (!chat) {
      return;
    }
    const isPreview = chat.lastMessage?.id === message.id;
    const uncounted = message.deleted && chat.unreadCount > 0 && message.id > chat.me.lastReadMessageId;
    if (isPreview || uncounted) {
      // As it is: an edit that can't be read mustn't keep the old words.
      this.put([
        {
          ...chat,
          lastMessage: isPreview ? message : chat.lastMessage,
          unreadCount: chat.unreadCount - (uncounted ? 1 : 0),
        },
      ]);
    }
  }

  /** A new pin order, shown before the server confirms it. */
  applyPinOrder(chatIds: number[]) {
    const chats: Chat[] = [];
    chatIds.forEach((id, index) => {
      const chat = this.get(id);
      if (chat) {
        chats.push({ ...chat, me: { ...chat.me, pinOrder: index + 1 } });
      }
    });
    this.upsert(chats);
  }

  /** Reading up to a message, before the server confirms it. */
  markReadLocally(chatId: number, upTo: number) {
    const chat = this.get(chatId);
    if (chat && (chat.unreadCount > 0 || chat.me.lastReadMessageId < upTo)) {
      this.upsert([
        {
          ...chat,
          unreadCount: 0,
          me: {
            ...chat.me,
            lastReadMessageId: Math.max(chat.me.lastReadMessageId, upTo),
            markedUnread: false,
          },
        },
      ]);
    }
  }

  /** A name, photo or bio changed: update every copy we hold. */
  applyUser(user: IUser) {
    const affected = [...this.byId().values()].filter(
      (chat) =>
        chat.members.some((m) => m.Id === user.Id) || chat.lastMessage?.sender?.Id === user.Id,
    );
    this.upsert(affected.map((chat) => withUpdatedUser(chat, user)));
  }

  reset() {
    this.byId.set(new Map());
    this.next.set(null);
    this.nextArchived.set(undefined);
    this.nextRequests.set(undefined);
    this.requestsSeen.set(0);
    this.folders.set(NO_FOLDERS);
    this.loaded.set(false);
    this.fresh.set(new Set());
  }

  private markFresh(ids: number[]) {
    this.fresh.update((set) => new Set([...set, ...ids]));
    setTimeout(
      () =>
        this.fresh.update((set) => {
          const copy = new Set(set);
          ids.forEach((id) => copy.delete(id));
          return copy;
        }),
      FRESH_MS,
    );
  }
}

function newestMessage(chats: Chat[]): number {
  return Math.max(0, ...chats.map((chat) => chat.lastMessage?.id ?? 0));
}
