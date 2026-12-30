import { TestBed } from '@angular/core/testing';
import { Chat, ChatMessage, MyChatState } from 'src/app/models/chat.interface';
import { ChatsStore } from './chats.store';
import { LocalDb } from './local-db';

const me: MyChatState = {
  role: 'member',
  status: 'active',
  pinnedAt: null,
  pinOrder: null,
  archivedAt: null,
  mutedUntil: null,
  markedUnread: false,
  lastDeliveredMessageId: 0,
  lastReadMessageId: 0,
  clearedBeforeMessageId: 0,
  hiddenAt: null,
  blocked: false,
  awaitingAcceptance: false,
};

const message = (id: number, createdAt: string): ChatMessage => ({
  id,
  chatId: 9,
  clientMessageId: null,
  sender: { Id: 2, username: 'sam' },
  kind: 'text',
  text: `message ${id}`,
  system: null,
  replyTo: null,
  createdAt,
  editedAt: null,
  deleted: false,
  deletedById: null,
});

const chat: Chat = {
  id: 9,
  kind: 'direct',
  title: null,
  description: null,
  avatarUrl: null,
  createdAt: '2026-10-20T10:00:00Z',
  lastActivityAt: '2026-10-20T10:00:00Z',
  members: [],
  lastMessage: message(5, '2026-10-20T10:00:00Z'),
  unreadCount: 2,
  receipts: { deliveredUpTo: 0, readUpTo: 0 },
  me,
  policies: { editInfo: 'admins', addMember: 'admins', send: 'all' },
};

describe('ChatsStore', () => {
  let store: ChatsStore;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LocalDb,
          useValue: {
            putChats: async () => undefined,
            replaceChats: async () => undefined,
            setRequestsSeen: async () => undefined,
            setChatsNext: async () => undefined,
          },
        },
      ],
    });
    store = TestBed.inject(ChatsStore);
    store.replace([chat], null);
  });

  it('drops the preview once the clear point passes it', () => {
    store.applyState(9, { ...me, clearedBeforeMessageId: 5, lastReadMessageId: 5 }, 0);
    expect(store.get(9)?.lastMessage).toBeNull();
    expect(store.mainChats().map((c) => c.id)).toEqual([9]);
  });

  it('keeps a deleted chat out of the lists until a newer message arrives', () => {
    store.applyState(9, { ...me, clearedBeforeMessageId: 5, hiddenAt: '2026-10-21T00:00:00Z' }, 0);
    expect(store.chats()).toEqual([]);
    expect(store.get(9)).toBeDefined();

    store.applyMessage(message(6, '2026-10-21T09:00:00Z'), true);
    expect(store.mainChats().map((c) => c.id)).toEqual([9]);
    expect(store.get(9)?.unreadCount).toBe(1);
  });

  it('keeps a request out of your chats, contacts and unread count until you accept it', () => {
    store.upsert([{ ...chat, id: 10, me: { ...me, status: 'request' } }]);
    expect(store.chats().map((c) => c.id)).toEqual([9]);
    expect(store.mainChats().map((c) => c.id)).toEqual([9]);
    expect(store.requestChats().map((c) => c.id)).toEqual([10]);
    expect(store.totalUnread()).toBe(2);

    store.applyState(10, me, 0);
    expect(store.mainChats().map((c) => c.id)).toEqual([10, 9]);
    expect(store.requestChats()).toEqual([]);
  });

  it('takes a message deleted before you read it off the unread count', () => {
    store.applyChanged({ ...message(4, '2026-10-20T09:00:00Z'), deleted: true, text: null });
    expect(store.get(9)?.unreadCount).toBe(1);
    expect(store.get(9)?.lastMessage?.id).toBe(5);
    store.applyState(9, { ...me, lastReadMessageId: 5 }, 0);
    store.applyMessage(message(6, '2026-10-21T09:00:00Z'), true);
    store.applyChanged({ ...message(5, '2026-10-20T10:00:00Z'), deleted: true, text: null });
    expect(store.get(9)?.unreadCount).toBe(1);
  });

  it('reads the chat when you write in it from another device', () => {
    store.applyMessage(message(6, '2026-10-21T09:00:00Z'), 'own');
    expect(store.get(9)?.unreadCount).toBe(0);
    expect(store.get(9)?.me.lastReadMessageId).toBe(6);
  });

  it('counts requests from the server until they are all on the device', () => {
    store.folders.set({ archived: { count: 0, unread: 0 }, requests: { count: 3 } });
    expect(store.requestCount()).toBe(3);
    store.appendRequests([{ ...chat, id: 10, me: { ...me, status: 'request' } }], null);
    expect(store.requestCount()).toBe(1);
  });

  it('marks requests as new until the folder is opened, and again for a newer message', () => {
    store.upsert([{ ...chat, me: { ...me, status: 'request' } }]);
    expect(store.hasNewRequests()).toBe(true);
    store.markRequestsSeen();
    expect(store.hasNewRequests()).toBe(false);
    store.applyMessage(message(6, '2026-10-21T09:00:00Z'), false);
    expect(store.hasNewRequests()).toBe(true);
  });

  it("keeps words an answer from the server comes without, but not an edit's old ones", () => {
    const last = message(5, chat.createdAt);
    const sealed = { ...last, text: null, ciphertext: 'AAAA' };
    store.upsert([chat]);
    store.upsert([{ ...chat, unreadCount: 0, lastMessage: sealed }]);
    expect(store.get(9)).toMatchObject({ unreadCount: 0, lastMessage: { text: 'message 5', ciphertext: null } });
    store.applyChanged(sealed);
    expect(store.get(9)!.lastMessage!.text).toBeNull();
    store.applyMessage(last, true);
    expect(store.get(9)).toMatchObject({ unreadCount: 0, lastMessage: { text: 'message 5' } });
  });
});
