import { TestBed } from '@angular/core/testing';
import { Chat, ChatMessage, Update } from 'src/app/models/chat.interface';
import { DevicePrefs } from 'src/app/core/device-prefs.service';
import { Encryption } from '../encryption/encryption.service';
import { ChatsStore } from '../state/chats.store';
import { LocalDb } from '../state/local-db';
import { MessagesStore } from '../state/messages.store';
import { OutboxStore } from '../state/outbox.store';
import { ChatService } from './chat.service';
import { CustomSocketService } from './custom-socket.service';

const chat = {
  id: 9,
  kind: 'direct',
  lastActivityAt: '2026-10-20T10:00:00Z',
  members: [{ Id: 1 }, { Id: 2 }],
  lastMessage: null,
  unreadCount: 0,
  me: { status: 'active', lastReadMessageId: 0, clearedBeforeMessageId: 0 },
} as unknown as Chat;

const message = (id: number, from: number, extra: Partial<ChatMessage> = {}) =>
  ({ id, chatId: 9, sender: { Id: from }, kind: 'text', text: `message ${id}`, createdAt: '2026-10-21T10:00:00Z', ...extra }) as ChatMessage;

const arrives = (seq: number, message: ChatMessage) => ({ seq, type: 'message.new', data: { message } }) as Update;

/** A server that answers when the test says so. */
class FakeSocket {
  readonly ioSocket = { connected: true, io: { on: () => undefined } };
  private readonly handlers = new Map<string, (data: any) => void>();
  readonly asked: { event: string; data: any; answer: (ack: object) => void }[] = [];
  on = (event: string, handler: (data: any) => void) => void this.handlers.set(event, handler);
  connectAs = () => undefined;
  disconnect = () => undefined;
  emit = () => undefined;
  hear = (event: string, data: object) => this.handlers.get(event)!(data);
  request = (event: string, data: object = {}) =>
    this.ioSocket.connected
      ? new Promise<object>((answer) => this.asked.push({ event, data, answer }))
      : Promise.resolve({ ok: false, error: 'offline' });
  requests = (event: string) => this.asked.filter((r) => r.event === event);
}

/** Encryption where nothing is encrypted. */
const plainOnly = {
  start: () => undefined,
  stop: () => undefined,
  prepare: async () => undefined,
  revealUpdate: async (update: Update) => update,
  reveal: async (messages: ChatMessage[]) => messages,
  revealChats: async (chats: Chat[]) => chats,
  recoverFrom: async () => null,
  startedAt: async () => undefined,
  encryptNew: () => false,
};

const settled = () => new Promise((done) => setTimeout(done));

describe('ChatService: keeping up with the server', () => {
  let socket: FakeSocket;
  let service: ChatService;

  beforeEach(async () => {
    socket = new FakeSocket();
    const kept: Record<string, unknown> = {
      getChats: [chat],
      getOutbox: [],
      getSeq: 10,
      getDrafts: {},
      getRequestsSeen: 0,
      getChatsNext: { lastActivityAt: '2026-10-01T10:00:00Z', id: 3 },
    };
    const db = new Proxy({}, { get: (_, name: string) => async () => kept[name] });
    TestBed.configureTestingModule({
      providers: [
        { provide: CustomSocketService, useValue: socket },
        { provide: LocalDb, useValue: db },
        { provide: Encryption, useValue: plainOnly },
        { provide: DevicePrefs, useValue: { apply: () => undefined, clear: () => undefined } },
      ],
    });
    service = TestBed.inject(ChatService);
    await service.start({ Id: 1 });
    service.connection.set('online');
  });
  afterEach(() => service.stop());

  it('still knows there are older chats after a reload', () => {
    expect(TestBed.inject(ChatsStore).next()).toEqual({ lastActivityAt: '2026-10-01T10:00:00Z', id: 3 });
  });

  it('stops asking when the connection drops while it catches up', async () => {
    socket.hear('update', arrives(13, message(53, 2))); // 11 and 12 are missing
    await settled();
    const request = vi.spyOn(socket, 'request');
    // Without a limit, the old endless loop would hang this test instead of failing it.
    request.mockImplementation(async () => {
      if (request.mock.calls.length > 50) {
        throw new Error('asked without end');
      }
      return { ok: false, error: 'offline' };
    });
    socket.ioSocket.connected = false;
    socket.requests('sync')[0].answer({ ok: false, error: 'offline' });
    await settled();
    expect(request.mock.calls.length).toBeLessThan(5);
  });

  it('sends what was written while it caught up', async () => {
    socket.hear('update', arrives(12, message(52, 2)));
    await settled();
    service.send({ chatId: 9 }, 'meanwhile');
    await settled();
    expect(socket.requests('message.send')).toEqual([]);
    socket.requests('sync')[0].answer({ ok: true, updates: [arrives(11, message(51, 2))], seq: 12, hasMore: false, reset: false });
    await settled();
    expect(socket.requests('message.send').map((r) => r.data.text)).toEqual(['meanwhile']);
    expect(TestBed.inject(ChatsStore).get(9)?.lastMessage?.id).toBe(52);
  });

  it('shows a sent message once when its update beats the acknowledgement', async () => {
    const outbox = TestBed.inject(OutboxStore);
    service.send({ chatId: 9 }, 'hello');
    await settled();
    const [{ data, answer }] = socket.requests('message.send');
    const stored = message(51, 1, { clientMessageId: data.clientMessageId });
    socket.hear('update', arrives(11, stored));
    await settled();
    expect(outbox.entries()).toEqual([]);
    answer({ ok: true, message: stored, chatId: 9 });
    await settled();
    expect(outbox.entries()).toEqual([]);
    expect(TestBed.inject(ChatsStore).get(9)?.lastMessage?.id).toBe(51);
  });

  it('does not count lines like "Maya added Bob" as unread', async () => {
    socket.hear('update', arrives(11, message(51, 2, { sender: null, kind: 'system' })));
    await settled();
    expect(TestBed.inject(ChatsStore).get(9)).toMatchObject({ unreadCount: 0, lastMessage: { id: 51 } });
    socket.hear('update', arrives(12, message(52, 2)));
    await settled();
    expect(TestBed.inject(ChatsStore).get(9)?.unreadCount).toBe(1);
  });

  it('lets go of unsent messages to a group that was deleted', async () => {
    service.send({ chatId: 9 }, 'too late');
    await settled();
    socket.requests('message.send')[0].answer({ ok: false, error: "You're not a member of that chat.", code: 'refused' });
    await settled();
    expect(TestBed.inject(OutboxStore).entries().length).toBe(1);
    socket.hear('update', { seq: 11, type: 'chat.removed', data: { chatId: 9 } });
    await settled();
    expect(TestBed.inject(OutboxStore).entries()).toEqual([]);
  });

  it('takes the text of a deleted message out of the replies that quote it', async () => {
    const messages = TestBed.inject(MessagesStore);
    const quote = { id: 51, senderId: 2, excerpt: 'message 51' };
    messages.applyLatest(9, [message(51, 2), message(52, 1, { replyTo: quote })], false);
    socket.hear('update', {
      seq: 11,
      type: 'message.deleted',
      data: { message: message(51, 2, { text: null, deleted: true }) },
    });
    await settled();
    expect(messages.history(9)?.messages.map((m) => m.replyTo?.excerpt)).toEqual([undefined, null]);
  });
});

describe('ChatService: editing', () => {
  const sent: { event: string; data: object }[] = [];
  const message = { id: 5, chatId: 9, text: 'tpyo' } as ChatMessage;
  let known: Chat | undefined;
  let service: ChatService;

  beforeEach(() => {
    sent.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CustomSocketService,
          useValue: {
            on: () => undefined,
            ioSocket: { on: () => undefined, io: { on: () => undefined } },
            request: async (event: string, data: object) => {
              sent.push({ event, data });
              return { ok: true, message };
            },
          },
        },
        {
          provide: Encryption,
          useValue: {
            sealEdit: async () => ({ ciphertext: 'AAAA', epoch: 1 }),
            reveal: async (messages: ChatMessage[]) => messages,
          },
        },
        { provide: MessagesStore, useValue: { replace: () => undefined } },
        { provide: ChatsStore, useValue: { get: () => known, applyChanged: () => undefined } },
      ],
    });
    service = TestBed.inject(ChatService);
  });

  it('edits with plain words only where the chat is known to be plain', async () => {
    known = undefined;
    expect(await service.editMessage(message, 'typo')).toContain("Couldn't save");
    expect(sent).toEqual([]);

    known = { id: 9, mls: { groupId: 'g', epoch: 1 } } as Chat;
    expect(await service.editMessage(message, 'typo')).toBeNull();
    expect(sent.pop()).toEqual({ event: 'message.edit', data: { messageId: 5, ciphertext: 'AAAA', epoch: 1 } });

    known = { id: 9, mls: null } as Chat;
    expect(await service.editMessage(message, 'typo')).toBeNull();
    expect(sent.pop()).toEqual({ event: 'message.edit', data: { messageId: 5, text: 'typo' } });
  });
});
