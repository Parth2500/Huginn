import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { Chat, ChatMessage, Update } from 'src/app/models/chat.interface';
import { CustomSocketService } from '../services/custom-socket.service';
import { ChatsStore } from '../state/chats.store';
import { LocalDb, OutboxEntry, Plain, SealedKeys } from '../state/local-db';
import { MessagesStore } from '../state/messages.store';
import { Behind, CantSend, Encryption } from './encryption.service';
import { KeyHolder, Keys } from './key-holder';
import type { DeviceRef, Handshake, Save } from './mls-client';

type Deliver = (made: Handshake) => Promise<boolean>;

const base64 = (text: string) => btoa(text);

/** What this browser keeps, in memory. */
class FakeDb {
  plain = new Map<string, Plain>();
  keys: SealedKeys | undefined;
  decrypted = 0;
  skipped: number | null = null;
  available = async () => true;
  getPlain = async (hashes: string[]) => new Map([...this.plain].filter(([hash]) => hashes.includes(hash)));
  putPlain = async (plain: Plain) => void this.plain.set(plain.hash, plain);
  getMessage = async () => undefined;
  getKeys = async () => this.keys;
  setKeys = async (keys: SealedKeys) => void (this.keys = keys);
  getDecryptedSeq = async () => this.decrypted;
  setDecryptedSeq = async (seq: number) => void (this.decrypted = seq);
  getSkippedSeq = async () => this.skipped;
  noteSkippedSeq = async (seq: number) => void (this.skipped ??= seq);
}

/** An MLS client that is in the group already. A ciphertext is its content, in the clear. */
class FakeKeys implements Partial<Keys> {
  fresh = true;
  from: DeviceRef = { userId: 2, deviceId: 20 };
  in: DeviceRef[] = [{ userId: 1, deviceId: 10 }, { userId: 2, deviceId: 20 }];
  decrypts = 0;
  /** Who was let in and taken out. */
  log: string[] = [];
  keyPackages = async () => [];
  epoch = async () => 1;
  members = async () => this.in;
  encrypt = async (_group: string, text: Uint8Array) => ({ ciphertext: text, epoch: 1 });
  remove = async (_group: string, devices: DeviceRef[], deliver: Deliver) => {
    await this.commit(deliver);
    this.in = this.in.filter((device) => !devices.some((d) => d.deviceId === device.deviceId));
    this.log.push(`out ${devices.map((d) => d.deviceId)}`);
  };
  add = async (_group: string, packages: { device: DeviceRef }[], deliver: Deliver) => {
    await this.commit(deliver);
    this.in = [...this.in, ...packages.map((p) => p.device)];
    this.log.push(`in ${packages.map((p) => p.device.deviceId)}`);
  };
  private async commit(deliver: Deliver) {
    const bytes = new Uint8Array([1]);
    if (!(await deliver({ commit: bytes, welcome: bytes, groupInfo: bytes }))) {
      throw Object.assign(new Error('refused'), { name: 'CommitRefused' });
    }
  }
  decrypt = async (_group: string, ciphertext: Uint8Array, save: Save) => {
    this.decrypts++;
    await save(this.from, ciphertext);
    return true;
  };
}

const message = (id: number, content: object | null, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  chatId: 9,
  clientMessageId: `client-${id}`,
  sender: { Id: 2, username: 'sam' },
  kind: 'text',
  text: null,
  ciphertext: content && base64(JSON.stringify(content)),
  system: null,
  replyTo: null,
  createdAt: '2026-12-30T10:00:00Z',
  editedAt: null,
  deleted: false,
  deletedById: null,
  ...extra,
});

const chat = { id: 9, kind: 'direct', members: [{ Id: 1 }, { Id: 2 }], mls: { groupId: 'g', epoch: 1 }, lastMessage: null } as unknown as Chat;

describe('Encryption', () => {
  let db: FakeDb;
  let keys: FakeKeys;
  let opens: () => Promise<Keys>;
  let encryption: Encryption;
  /** What the server answers. */
  let server: Record<string, object>;
  /** The chat as this browser knows it. */
  let stored: Chat;

  const arrives = async (seq: number, type: 'message.new' | 'message.edited', m: ChatMessage) => {
    const update = { seq, type, data: { message: m } } as Update;
    await encryption.prepare(update);
    return ((await encryption.revealUpdate(update)) as { data: { message: ChatMessage } }).data.message;
  };

  beforeEach(() => {
    db = new FakeDb();
    keys = new FakeKeys();
    server = {};
    stored = chat;
    opens = async () => keys as unknown as Keys;
    TestBed.configureTestingModule({
      providers: [
        { provide: LocalDb, useValue: db },
        { provide: HttpClient, useValue: { put: () => of({ id: 10, keyPackages: 50 }), post: () => of(server['claim'] ?? {}) } },
        { provide: CustomSocketService, useValue: { request: async (event: string) => ({ ok: true, ...server[event] }) } },
        { provide: ChatsStore, useValue: { get: (id: number) => (id === 9 ? stored : undefined) } },
        { provide: MessagesStore, useValue: { history: () => undefined } },
        {
          provide: KeyHolder,
          useValue: {
            supported: true,
            elsewhere: async () => false,
            use: (work: () => Promise<unknown>) => work(),
            open: () => opens(),
            close: () => undefined,
          },
        },
      ],
    });
    encryption = TestBed.inject(Encryption);
    encryption.start(1);
  });

  it('decrypts a message once and knows it when the server sends it again', async () => {
    const m = message(5, { v: 1, text: 'hi' });
    expect((await arrives(1, 'message.new', m)).text).toBe('hi');
    expect((await arrives(1, 'message.new', m)).text).toBe('hi');
    expect((await encryption.reveal([m]))[0]).toMatchObject({ text: 'hi', ciphertext: null });
    expect(keys.decrypts).toBe(1);
    expect(db.decrypted).toBe(1);
  });

  it('shows nothing that is not what its sender wrote there', async () => {
    const m = message(5, { v: 1, text: 'hi' });
    await arrives(1, 'message.new', m);
    // The server repeats it as another message, in another chat, or in someone else's name.
    for (const trick of [{ id: 6 }, { chatId: 8 }, { sender: { Id: 3 } }] as Partial<ChatMessage>[]) {
      expect((await encryption.reveal([{ ...m, ...trick }]))[0].text).toBeNull();
    }
    // It names another sender than the one whose keys these are.
    keys.from = { userId: 3, deviceId: 30 };
    expect((await arrives(2, 'message.new', message(7, { v: 1, text: 'I am Sam' }))).text).toBeNull();
    // It passes a new message off as an edit.
    keys.from = { userId: 2, deviceId: 20 };
    expect((await arrives(3, 'message.edited', message(5, { v: 1, text: 'bye' }))).text).toBeNull();
    // It puts plain words into an encrypted chat.
    expect((await encryption.reveal([message(8, null, { text: 'from the server' })]))[0]).toMatchObject({ text: null, ciphertext: '' });
  });

  it("applies an edit, and never shows the old words for one it can't read", async () => {
    await arrives(1, 'message.new', message(5, { v: 1, text: 'tpyo' }));
    expect((await arrives(2, 'message.edited', message(5, { v: 1, text: 'typo', editOf: 5 }))).text).toBe('typo');
    expect((await arrives(3, 'message.edited', message(5, { v: 1, text: 'other', editOf: 6 }))).text).toBeNull();
  });

  it('keeps what you send, and tells it apart from what you never sent', async () => {
    const entry = { clientMessageId: 'mine', text: 'hello', chatId: 9 } as OutboxEntry;
    const { ciphertext, epoch } = await encryption.seal(chat, entry);
    expect(epoch).toBe(1);
    const own = message(5, null, { ciphertext, clientMessageId: 'mine', sender: { Id: 1, username: 'me' } });
    expect((await encryption.reveal([{ ...own, clientMessageId: 'other' }]))[0].text).toBeNull();
    expect((await encryption.reveal([own]))[0].text).toBe('hello');
  });

  it('forgets what your own message said before you edited it', async () => {
    await encryption.seal(chat, { clientMessageId: 'mine', text: 'tpyo', chatId: 9 } as OutboxEntry);
    const mine = message(5, null, { clientMessageId: 'mine', sender: { Id: 1, username: 'me' } });
    const { ciphertext } = await encryption.sealEdit(chat, mine, 'typo');
    const put = vi.spyOn(db, 'putPlain');
    expect((await arrives(1, 'message.edited', { ...mine, ciphertext })).text).toBe('typo');
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ text: 'typo', messageId: 5 }), true);
  });

  it("sends nothing while someone who isn't in the chat could read it", async () => {
    keys.in = [...keys.in, { userId: 3, deviceId: 30 }];
    await expect(encryption.seal(chat, { clientMessageId: 'mine', text: 'secret' } as OutboxEntry)).rejects.toThrow(CantSend);
  });

  it('tries an update again when the keys fail to open, then goes on and remembers the place', async () => {
    opens = () => Promise.reject(new Error('locked'));
    const m = message(5, { v: 1, text: 'hi' });
    await expect(arrives(4, 'message.new', m)).rejects.toThrow('locked');
    await expect(arrives(4, 'message.new', m)).rejects.toThrow('locked');
    expect((await arrives(4, 'message.new', m)).text).toBeNull();
    expect(await db.getSkippedSeq()).toBe(4);
    expect(db.decrypted).toBe(0);

    // The page is loaded again, and they open.
    encryption.start(1);
    opens = async () => keys as unknown as Keys;
    expect(await encryption.recoverFrom()).toBe(4);
    expect((await arrives(4, 'message.new', m)).text).toBe('hi');
  });

  it('asks again when it was too fast for the server, and gives up a message only for a real no', async () => {
    keys.epoch = async () => null as unknown as number; // not in the group yet
    const m = message(5, { v: 1, text: 'hi' });
    server['mls.welcomes'] = { welcomes: [] };
    server['mls.group'] = { ok: false, error: "You're doing that too fast.", retryAfter: 9 };
    await expect(arrives(1, 'message.new', m)).rejects.toThrow('too fast');
    server['mls.group'] = { ok: false, error: 'You are not in this chat.' };
    expect((await arrives(1, 'message.new', m)).text).toBeNull();
  });

  describe('in a group', () => {
    const group = { ...chat, kind: 'group', members: [{ Id: 1 }, { Id: 3 }] } as unknown as Chat;
    const entry = { clientMessageId: 'mine', text: 'hello', chatId: 9 } as OutboxEntry;

    beforeEach(() => {
      stored = group;
      server['mls.members'] = {
        version: 4,
        memberIds: [1, 3],
        devices: [
          { userId: 1, deviceId: 10 },
          { userId: 3, deviceId: 30 },
          { userId: 3, deviceId: 31 },
        ],
      };
      server['mls.commit'] = { accepted: true };
      server['claim'] = {
        devices: [
          { userId: 3, deviceId: 30, keyPackage: base64('a') },
          { userId: 3, deviceId: 31, keyPackage: null },
        ],
      };
    });

    it('takes out who left and lets in who joined before it writes, once', async () => {
      keys.in.push({ userId: 1, deviceId: 11 }); // signed out since
      expect(await encryption.seal(group, entry)).toMatchObject({ epoch: 1, members: 4 });
      expect(keys.log).toEqual(['out 20,11', 'in 30']); // 31 has no package left, and joins by itself
      await encryption.seal(group, entry);
      expect(keys.log).toHaveLength(2);
    });

    it('goes on without new devices when the group has grown too big for the server', async () => {
      server['mls.commit'] = { ok: false, error: "That welcome can't be used." };
      keys.in = keys.in.filter((device) => device.userId !== 2); // nobody to take out
      expect(await encryption.seal(group, entry)).toMatchObject({ members: 4 });
      expect(keys.log).toEqual([]);
    });

    it('looks again when the server says that people changed', async () => {
      await encryption.seal(group, entry);
      encryption.outOfLine(9);
      server['mls.members'] = { version: 5, memberIds: [1, 3], devices: [{ userId: 1, deviceId: 10 }] };
      expect(await encryption.seal(group, entry)).toMatchObject({ members: 5 });
    });

    it("writes nothing while its list of people isn't the server's, or someone else changes the keys", async () => {
      stored = { ...group, members: [{ Id: 1 }] } as unknown as Chat;
      await expect(encryption.seal(stored, entry)).rejects.toThrow(Behind);
      expect(keys.log).toEqual([]);
      stored = group;
      server['mls.commit'] = { accepted: false };
      await expect(encryption.seal(group, entry)).rejects.toThrow(Behind);
      expect(keys.in.some((device) => device.userId === 2)).toBe(true);
    });
  });
});
