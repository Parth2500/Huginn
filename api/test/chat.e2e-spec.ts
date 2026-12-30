import { io } from 'socket.io-client';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  Account,
  accept,
  ask,
  connect,
  once,
  pause,
  register,
  openToGroups,
  startApp,
  TestApp,
} from './helpers';
import { RETENTION_MS, UpdatesService } from '../src/chat/updates.service';

/** Realtime protocol v1 (docs/huginn/architecture.md §4–5). */
describe('chats over Socket.IO', () => {
  let t: TestApp;
  let maya: Account;
  let sam: Account;
  let tess: Account;
  let rui: Account;
  const sockets: { socket: { disconnect(): void } }[] = [];

  beforeAll(async () => {
    t = await startApp();
    maya = await register(t.base, 'maya.chat');
    sam = await register(t.base, 'sam.chat');
    tess = await register(t.base, 'tess.chat');
    rui = await register(t.base, 'rui.chat');
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  const send = (
    socket: Parameters<typeof ask>[0],
    target: { chatId: number } | { toUserId: number },
    text: string,
    clientMessageId = randomUUID(),
  ) => ask(socket, 'message.send', { ...target, text, clientMessageId });

  let directId: number;

  it('opens a draft, and the other person sees nothing until the first message', async () => {
    const m = await open(maya);
    const s = await open(sam);
    expect(m.hello.protocol).toBe(1);

    const opened = await ask(m.socket, 'direct.open', { userId: sam.id });
    expect(opened.ok).toBe(true);
    expect(opened.chat).toBeNull();
    expect(opened.partner.username).toBe('sam.chat');
    expect(opened.partner.email).toBeUndefined();

    await pause(300);
    expect(s.updates()).toEqual([]);

    const sent = await send(m.socket, { toUserId: sam.id }, '  hello sam  ');
    expect(sent.ok).toBe(true);
    expect(sent.message.text).toBe('hello sam');
    directId = sent.chatId;
    await accept(s.socket, directId);

    await pause(300);
    // New contacts learn at once who is online, not only at their next connect.
    const sharedWith = (client: typeof s) =>
      client.events
        .filter((e) => e.name === 'presenceBatch')
        .map((e) => e.data);
    expect(sharedWith(s)).toEqual([[maya.id]]);
    expect(sharedWith(m)).toEqual([[sam.id]]);
    const types = s.updates().map((u) => `${u.seq}:${u.type}`);
    // The third is Sam accepting the request.
    expect(types).toEqual(['1:chat.new', '2:message.new', '3:chat.state']);
    const chat = s.updates()[0].data.chat;
    expect(chat.kind).toBe('direct');
    expect(chat.directKey).toBeUndefined();
    expect(chat.members.map((u: any) => u.username).sort()).toEqual([
      'maya.chat',
      'sam.chat',
    ]);
    expect(chat.members.every((u: any) => u.email === undefined)).toBe(true);
  });

  it('stores a retried send once', async () => {
    const m = await open(maya);
    const s = await open(sam);
    const id = randomUUID();
    const first = await send(m.socket, { chatId: directId }, 'only once', id);
    const again = await send(m.socket, { chatId: directId }, 'only once', id);
    expect(again.message.id).toBe(first.message.id);
    await pause(300);
    expect(s.updates().filter((u) => u.type === 'message.new')).toHaveLength(1);
  });

  it('stores a send once when two connections retry it at the same moment', async () => {
    const [one, two] = [await open(maya), await open(maya)];
    const request = {
      toUserId: sam.id,
      text: 'only once',
      clientMessageId: randomUUID(),
    };
    const [a, b] = await Promise.all(
      [one, two].map((c) => ask(c.socket, 'message.send', request)),
    );
    expect(a.error).toBeUndefined();
    expect(b.error).toBeUndefined();
    expect(a.message.id).toBe(b.message.id);
  });

  it('keeps one sender’s burst of messages in the order they were sent', async () => {
    const m = await open(maya);
    const texts = Array.from({ length: 10 }, (_, i) => `burst ${i}`);
    const acks = await Promise.all(
      texts.map((text) => send(m.socket, { chatId: directId }, text)),
    );
    const ids = acks.map((a) => a.message.id);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });

  it('replays missed updates with sync, in order', async () => {
    const away = await open(sam);
    const since = away.hello.seq;
    away.socket.disconnect();

    const m = await open(maya);
    await send(m.socket, { chatId: directId }, 'while you were away 1');
    await send(m.socket, { chatId: directId }, 'while you were away 2');

    const back = await open(sam);
    expect(back.hello.seq).toBe(since + 2);
    const sync = await ask(back.socket, 'sync', { sinceSeq: since });
    expect(sync.ok).toBe(true);
    expect(sync.reset).toBe(false);
    expect(sync.updates.map((u: any) => [u.seq, u.data.message.text])).toEqual([
      [since + 1, 'while you were away 1'],
      [since + 2, 'while you were away 2'],
    ]);
    const upToDate = await ask(back.socket, 'sync', { sinceSeq: sync.seq });
    expect(upToDate.updates).toEqual([]);
  });

  it('counts unread on the server and clears it on read, for every device', async () => {
    const phone = await open(sam);
    const laptop = await open(sam);
    const listed = await ask(laptop.socket, 'chats.list');
    const chat = listed.chats.find((c: any) => c.id === directId);
    expect(chat.unreadCount).toBeGreaterThan(0);
    expect(chat.lastMessage.text).toBe('while you were away 2');

    const read = await ask(laptop.socket, 'chat.read', {
      chatId: directId,
      upTo: chat.lastMessage.id,
    });
    expect(read.ok).toBe(true);
    await pause(300);
    const state = phone.updates().find((u) => u.type === 'chat.state');
    expect(state).toBeDefined();
    expect(state.data.unreadCount).toBe(0);
    expect(state.data.me.lastReadMessageId).toBe(chat.lastMessage.id);
  });

  it('pages history newest first, before a message id', async () => {
    const m = await open(maya);
    const latest = await ask(m.socket, 'chat.open', { chatId: directId });
    expect(latest.ok).toBe(true);
    const ids = latest.messages.map((x: any) => x.id);
    expect([...ids].sort((a, b) => b - a)).toEqual(ids);
    const older = await ask(m.socket, 'messages.page', {
      chatId: directId,
      before: ids[ids.length - 1],
    });
    expect(older.messages.every((x: any) => x.id < ids[ids.length - 1])).toBe(
      true,
    );
  });

  it('requires a name and at least two other people for a group', async () => {
    await openToGroups(t.base, sam, tess);
    const m = await open(maya);
    const tooSmall = await ask(m.socket, 'group.create', {
      title: 'Pair',
      memberIds: [sam.id],
    });
    expect(tooSmall.ok).toBe(false);
    expect(tooSmall.error).toContain('at least two other people');

    const t1 = await open(tess);
    // Listen before asking: the update can reach Tess before Maya's acknowledgement.
    const heard = once(t1.socket, 'update');
    const created = await ask(m.socket, 'group.create', {
      title: '  Launch crew ',
      memberIds: [sam.id, tess.id, tess.id],
    });
    expect(created.ok).toBe(true);
    expect(created.chat.title).toBe('Launch crew');
    expect(created.chat.me.role).toBe('owner');
    expect(created.chat.members).toHaveLength(3);
    const update = await heard;
    expect(update.type).toBe('chat.new');
    expect(update.data.chat.me.role).toBe('member');
  });

  it('refuses to open or write to a chat you are not in', async () => {
    const r = await open(rui);
    const opened = await ask(r.socket, 'chat.open', { chatId: directId });
    expect(opened).toEqual({
      ok: false,
      error: "You're not a member of that chat.",
    });
    const page = await ask(r.socket, 'messages.page', { chatId: directId });
    expect(page.ok).toBe(false);
    const sent = await send(r.socket, { chatId: directId }, 'let me in');
    expect(sent.ok).toBe(false);
    const got = await ask(r.socket, 'chat.get', { chatId: directId });
    expect(got.ok).toBe(false);
  });

  it('sends typing only to people who have the chat open', async () => {
    const m = await open(maya);
    const s = await open(sam);
    const r = await open(rui);
    m.socket.emit('typing', { chatId: directId }); // not opened yet: ignored
    await ask(m.socket, 'chat.open', { chatId: directId });
    await ask(s.socket, 'chat.open', { chatId: directId });
    m.socket.emit('typing', { chatId: directId });
    const typing = await once(s.socket, 'typing');
    expect(typing).toMatchObject({
      chatId: directId,
      user: { username: 'maya.chat' },
    });
    await pause(200);
    expect(s.events.filter((e) => e.name === 'typing')).toHaveLength(1);
    expect(r.events.filter((e) => e.name === 'typing')).toHaveLength(0);
  });

  it('rejects empty, over-long and unidentified messages', async () => {
    const m = await open(maya);
    const empty = await send(m.socket, { chatId: directId }, '   ');
    expect(empty.ok).toBe(false);
    const long = await send(m.socket, { chatId: directId }, 'x'.repeat(2001));
    expect(long.error).toContain('2000');
    const noId = await ask(m.socket, 'message.send', {
      chatId: directId,
      text: 'hi',
    });
    expect(noId.error).toContain('clientMessageId');
  });

  it('answers a request that comes before it has looked up the session', async () => {
    for (let i = 0; i < 10; i++) {
      const socket = io(t.base, {
        extraHeaders: { cookie: maya.cookie },
        transports: ['websocket'],
      });
      sockets.push({ socket });
      // Sent with the connection itself, without waiting for hello.
      const answer = await ask(socket, 'chats.folders');
      expect(answer.error).toBeUndefined();
    }
  });

  it('turns away a socket without a valid session', async () => {
    const { io } = await import('socket.io-client');
    const bad = io(t.base, {
      extraHeaders: { cookie: 'huginn_session=not-a-session' },
      transports: ['websocket'],
    });
    expect((await once(bad, 'unauthorized')).message).toContain(
      'Sign in again',
    );
    bad.disconnect();
  });

  it('stores one set of data under each kind of update it is sent as', async () => {
    const updates = t.app.get(UpdatesService);
    const from = await updates.currentSeq(sam.id);
    const data = { chatId: directId, message: {} } as never;
    const kinds = ['message.new', 'chat.removed', 'message.new'] as const;
    await updates.append(
      t.app.get(DataSource).manager,
      kinds.map((type) => ({ userId: sam.id, payload: { type, data } })),
    );
    const stored = (await updates.since(sam.id, from)).updates.map(
      ({ type, data }) => ({ type, data }),
    );
    expect(stored).toEqual(kinds.map((type) => ({ type, data })));
  });

  // Last: pruning empties every test user's log.
  it('tells a device to reload once the updates it missed are pruned', async () => {
    const away = await open(sam);
    const since = away.hello.seq;
    away.socket.disconnect();
    const m = await open(maya);
    await send(m.socket, { chatId: directId }, 'sent before the prune');

    const pruned = await t.app
      .get(UpdatesService)
      .prune(new Date(Date.now() + RETENTION_MS + 1000));
    expect(pruned).toBeGreaterThan(0);

    const back = await open(sam);
    const sync = await ask(back.socket, 'sync', { sinceSeq: since });
    expect(sync.reset).toBe(true);
    expect(sync.seq).toBe(since + 1);
  });
});

describe('a server fault while connecting', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.close());

  it('drops the connection to be retried, without signing the client out', async () => {
    const account = await register(t.base, 'blip.connect');
    vi.spyOn(t.app.get(UpdatesService), 'currentSeq').mockRejectedValueOnce(
      new Error('database blip'),
    );
    const socket = io(t.base, {
      extraHeaders: { cookie: account.cookie },
      transports: ['websocket'],
    });
    const events: string[] = [];
    socket.onAny((name: string) => events.push(name));
    const reason = await new Promise((done) => socket.on('disconnect', done));
    expect(events).not.toContain('unauthorized');
    // Socket.IO reconnects by itself after this reason, not after "io server disconnect".
    expect(reason).toBe('transport close');
    socket.disconnect();
  });
});
