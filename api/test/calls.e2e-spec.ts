import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { CallsService } from '../src/chat/calls.service';
import { ChatsService } from '../src/chat/chats.service';
import { Message } from '../src/chat/entities/message.entity';
import {
  Account,
  accept,
  ask,
  connect,
  pause,
  register,
  startApp,
  TestApp,
} from './helpers';

// Read when the app loads (inside startApp), so a short ring keeps the timeout test quick.
process.env.CALL_RING_MS = '300';

/** One-to-one audio calls: the rules and the history (docs/superpowers/specs/2026-12-15-one-to-one-calls-design.md). */
describe('calls', () => {
  let t: TestApp;
  let calls: CallsService;
  let chats: ChatsService;
  let db: DataSource;
  const sockets: { socket: { disconnect(): void } }[] = [];
  const suffix = randomUUID().slice(0, 6);

  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  const person = (name: string) => register(t.base, `${name}${suffix}`);
  /** Makes the two of them contacts: a message, then accepting it. */
  const befriend = async (a: Account, b: Account) => {
    const ca = await open(a);
    const cb = await open(b);
    const sent = await ask(ca.socket, 'message.send', {
      toUserId: b.id,
      text: 'hello',
      clientMessageId: randomUUID(),
    });
    await accept(cb.socket, sent.message.chatId);
    return { ca, cb, chatId: sent.message.chatId as number };
  };
  /** The newest system line of a chat, with its event decoded. */
  const lastEvent = async (chatId: number) => {
    const row = await db.manager.findOneOrFail(Message, {
      where: { chatId, kind: 'system' },
      order: { id: 'DESC' },
    });
    return JSON.parse(row.body);
  };

  beforeAll(async () => {
    t = await startApp();
    calls = t.app.get(CallsService);
    chats = t.app.get(ChatsService);
    db = t.app.get(DataSource);
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  it('starts a call between contacts', async () => {
    const [a, b] = [await person('ann'), await person('ben')];
    const { chatId } = await befriend(a, b);
    const call = await calls.start(a.id, b.id);
    expect(call).toMatchObject({
      chatId,
      callerId: a.id,
      calleeId: b.id,
      state: 'ringing',
      reason: null,
    });
  });

  it('refuses a stranger, a blocked caller and a nobody callee with the same message', async () => {
    const [a, b, c, d, stranger] = await Promise.all(
      ['cat', 'dan', 'eve', 'fay', 'gus'].map(person),
    );
    await befriend(a, b);
    await befriend(a, c);
    await befriend(a, d);
    await chats.block(b.id, a.id);
    await chats.setPrivacy(c.id, { callPolicy: 'nobody' });
    const refusals = await Promise.all(
      [stranger, b, c].map((callee) =>
        calls.start(a.id, callee.id).catch((e: Error) => e.message),
      ),
    );
    expect(refusals).toEqual(Array(3).fill("Can't call this person."));
    // d kept the default (contacts) and a is one of them.
    await expect(calls.start(a.id, d.id)).resolves.toMatchObject({
      state: 'ringing',
    });
  });

  it('a second call while someone is on a call is busy', async () => {
    const [a, b, c] = await Promise.all(['hal', 'ivy', 'jon'].map(person));
    await befriend(a, b);
    await befriend(c, b);
    await calls.start(a.id, b.id);
    const refused = await calls.start(c.id, b.id).catch((e: Error) => e);
    expect((refused as Error).message).toBe('Busy.');
  });

  it('both calling each other at once gives one call and a busy', async () => {
    const [a, b] = await Promise.all(['kim', 'lee'].map(person));
    await befriend(a, b);
    const results = await Promise.allSettled([
      calls.start(a.id, b.id),
      calls.start(b.id, a.id),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('ending a call writes "Call · m:ss" into the direct chat', async () => {
    const [a, b] = await Promise.all(['max', 'nia'].map(person));
    const { chatId } = await befriend(a, b);
    const ringing = await calls.start(a.id, b.id);
    await calls.accept(b.id, ringing.id);
    await pause(1100);
    const { call, changed } = await calls.end(a.id, ringing.id);
    expect(changed).toBe(true);
    expect(call).toMatchObject({ state: 'ended', reason: 'completed' });
    expect(await lastEvent(chatId)).toMatchObject({
      type: 'call.ended',
      callId: ringing.id,
      callerId: a.id,
      reason: 'completed',
      seconds: 1,
    });
    // Ending twice changes nothing.
    expect((await calls.end(b.id, ringing.id)).changed).toBe(false);
  });

  it('a decline and a cancel before the answer leave their own lines', async () => {
    const [a, b] = await Promise.all(['oli', 'pam'].map(person));
    const { chatId } = await befriend(a, b);
    const first = await calls.start(a.id, b.id);
    await calls.decline(b.id, first.id);
    expect(await lastEvent(chatId)).toMatchObject({ reason: 'declined' });
    const second = await calls.start(a.id, b.id);
    await calls.end(a.id, second.id);
    expect(await lastEvent(chatId)).toMatchObject({ reason: 'missed' });
  });

  it('only the two people in a call can end it', async () => {
    const [a, b, c] = await Promise.all(['quin', 'rob', 'sia'].map(person));
    await befriend(a, b);
    const call = await calls.start(a.id, b.id);
    await expect(calls.end(c.id, call.id)).rejects.toThrow();
  });

  it('a ringing call nobody answers becomes missed after the timeout', async () => {
    const [a, b] = await Promise.all(['tom', 'uma'].map(person));
    const { chatId } = await befriend(a, b);
    const call = await calls.start(a.id, b.id);
    await pause(700);
    // The service's own timer has already ended it.
    expect((await calls.expire(call.id)).changed).toBe(false);
    expect(await lastEvent(chatId)).toMatchObject({
      type: 'call.ended',
      callId: call.id,
      reason: 'missed',
    });
  });
});
