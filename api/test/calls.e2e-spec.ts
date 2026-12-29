import { createHmac, randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { CallsService } from '../src/chat/calls.service';
import { ChatsService } from '../src/chat/chats.service';
import { Message } from '../src/chat/entities/message.entity';
import { DeviceSender } from '../src/notifications/device-sender';
import { PushOutcome } from '../src/notifications/push-sender';
import {
  Account,
  accept,
  api,
  ask,
  clockIn,
  connect,
  pause,
  register,
  startApp,
  TestApp,
} from './helpers';

// Read when a call starts or a phone drops, so short timeouts keep these tests quick.
process.env.CALL_RING_MS = '300';
process.env.CALL_GONE_MS = '300';
process.env.TURN_URL = 'turn:100.64.0.1:3478';
process.env.TURN_SECRET = 'test-secret';

class FakeDeviceSender extends DeviceSender {
  sent: { token: string; data: Record<string, string> }[] = [];
  get enabled() {
    return true;
  }
  send(token: string, data: Record<string, string>): Promise<PushOutcome> {
    this.sent.push({ token, data });
    return Promise.resolve('sent');
  }
}

/** One-to-one audio calls: the rules and the history (docs/superpowers/specs/2026-12-15-one-to-one-calls-design.md). */
describe('calls', () => {
  let t: TestApp;
  let calls: CallsService;
  let chats: ChatsService;
  let db: DataSource;
  const devices = new FakeDeviceSender();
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
    t = await startApp((builder) =>
      builder.overrideProvider(DeviceSender).useValue(devices),
    );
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

  it('hands relay credentials only to someone in a call', async () => {
    const [a, b, c] = [
      await person('abe'),
      await person('bea'),
      await person('cal'),
    ];
    await befriend(a, b);
    await calls.start(a.id, b.id);
    const ca = await open(a);
    const { servers } = await ask(ca.socket, 'call.ice', {});
    const [server] = servers;
    expect(server.urls).toEqual(['turn:100.64.0.1:3478?transport=udp']);
    const [expires, who] = server.username.split(':');
    expect(Number(expires) * 1000).toBeGreaterThan(Date.now());
    expect(who).toBe(String(a.id));
    expect(server.credential).toBe(
      createHmac('sha1', 'test-secret')
        .update(server.username)
        .digest('base64'),
    );
    const cc = await open(c);
    expect(await ask(cc.socket, 'call.ice', {})).toMatchObject({
      ok: false,
      error: 'No such call.',
    });
  });

  it('tells a phone that connects while it is ringing', async () => {
    const [a, b] = [await person('rae'), await person('rex')];
    await befriend(a, b);
    const call = await calls.start(a.id, b.id);
    const late = await open(b);
    await pause(200);
    const ring = late.events.find((e) => e.name === 'call.incoming');
    expect(ring?.data.call.id).toBe(call.id);
    expect(ring?.data.from).toEqual({ id: a.id, name: `rae${suffix}` });
  });

  it('a second call while someone is on a call is busy', async () => {
    const [a, b, c] = await Promise.all(['hal', 'ida', 'jon'].map(person));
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

  type Client = Awaited<ReturnType<typeof open>>;
  /** Waits for an event the client has received (or will receive) that fits. */
  const seen = async (
    client: Client,
    name: string,
    fits: (data: any) => boolean = () => true,
  ) => {
    for (let i = 0; i < 150; i++) {
      const hit = client.events.find((e) => e.name === name && fits(e.data));
      if (hit) {
        return hit.data;
      }
      await pause(20);
    }
    throw new Error(`never saw "${name}"`);
  };

  it('the callee gets call.incoming, and both sides hear call.state on accept', async () => {
    const [a, b] = await Promise.all(['vic', 'wes'].map(person));
    const { ca, cb } = await befriend(a, b);
    const started = await ask(ca.socket, 'call.start', { userId: b.id });
    expect(started).toMatchObject({ ok: true, call: { state: 'ringing' } });
    expect(await seen(cb, 'call.incoming')).toMatchObject({
      call: { id: started.call.id, callerId: a.id },
      from: { id: a.id, name: a.username },
    });
    await ask(cb.socket, 'call.accept', { callId: started.call.id });
    for (const client of [ca, cb]) {
      expect(
        await seen(client, 'call.state', (d) => d.call.state === 'active'),
      ).toMatchObject({ call: { id: started.call.id } });
    }
  });

  it('the push for a call follows previews and do not disturb', async () => {
    const [a, b] = await Promise.all(['xena', 'yuri'].map(person));
    const { ca, cb } = await befriend(a, b);
    const token = `token-${randomUUID()}`;
    await api(t.base, b.cookie, '/notifications/device', {
      method: 'PUT',
      body: JSON.stringify({ token }),
    });
    const ring = async (settings: object) => {
      await ask(cb.socket, 'settings.update', settings);
      devices.sent = [];
      const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
      await pause(100);
      const pushes = devices.sent
        .filter((p) => p.token === token)
        .map((p) => p.data);
      await ask(ca.socket, 'call.end', { callId: call.id });
      return { callId: `${call.id}`, pushes };
    };

    const plain = await ring({});
    expect(plain.pushes).toEqual([
      { type: 'call', callId: plain.callId, name: a.username },
    ]);
    const hidden = await ring({ notifyPreviews: false });
    expect(hidden.pushes).toEqual([{ type: 'call', callId: hidden.callId }]);
    const quiet = await ring({
      dndUntil: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(quiet.pushes).toEqual([]);
    const scheduled = await ring({
      dndUntil: null,
      quietHours: true,
      quietStart: clockIn('Asia/Kolkata', -1),
      quietEnd: clockIn('Asia/Kolkata', 1),
      quietZone: 'Asia/Kolkata',
    });
    expect(scheduled.pushes).toEqual([]);
    expect((await ring({ quietHours: false })).pushes).toHaveLength(1);
  });

  it('a phone that lost its connection can ask how its call stands, and nobody else can', async () => {
    const [a, b, c] = await Promise.all(['una', 'vera', 'wade'].map(person));
    const { ca } = await befriend(a, b);
    const call = await calls.start(a.id, b.id);
    await calls.decline(b.id, call.id);
    expect(await ask(ca.socket, 'call.get', { callId: call.id })).toMatchObject(
      {
        call: { id: call.id, state: 'ended', reason: 'declined' },
      },
    );
    const { socket } = await open(c);
    expect(await ask(socket, 'call.get', { callId: call.id })).toMatchObject({
      error: 'No such call.',
    });
  });

  it('of two phones that answer, only the first is told it did', async () => {
    const [a, b] = await Promise.all(['abbot', 'bertha'].map(person));
    const { cb } = await befriend(a, b);
    const second = await open(b);
    const call = await calls.start(a.id, b.id);
    const answers = await Promise.all(
      [cb, second].map(({ socket }) =>
        ask(socket, 'call.accept', { callId: call.id }),
      ),
    );
    expect(answers.filter((r) => r.call?.state === 'active')).toHaveLength(1);
    expect(
      answers.filter((r) => r.error === 'This call is no longer ringing.'),
    ).toHaveLength(1);
  });

  it('a signal reaches the other side only, and only for a live call', async () => {
    const [a, b, c] = await Promise.all(['xan', 'yul', 'zed'].map(person));
    const { ca, cb } = await befriend(a, b);
    const cc = await open(c);
    const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
    await ask(cb.socket, 'call.accept', { callId: call.id });
    const sdp = { type: 'offer', sdp: 'v=0' };
    expect(
      await ask(ca.socket, 'call.signal', { callId: call.id, data: sdp }),
    ).toMatchObject({ ok: true });
    expect(await seen(cb, 'call.signal')).toEqual({
      callId: call.id,
      data: sdp,
    });
    expect(ca.events.some((e) => e.name === 'call.signal')).toBe(false);
    // Someone outside the call can neither signal nor hang it up.
    for (const event of ['call.signal', 'call.end', 'call.accept']) {
      expect(
        await ask(cc.socket, event, { callId: call.id, data: sdp }),
      ).toMatchObject({ ok: false });
    }
    await ask(ca.socket, 'call.end', { callId: call.id });
    expect(
      await ask(ca.socket, 'call.signal', { callId: call.id, data: sdp }),
    ).toMatchObject({ ok: false });
  });

  it('a signal that is not a small object is refused', async () => {
    const [a, b] = await Promise.all(['ada', 'bo'].map(person));
    const { ca, cb } = await befriend(a, b);
    const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
    await ask(cb.socket, 'call.accept', { callId: call.id });
    for (const data of ['text', null, { sdp: 'x'.repeat(40_000) }]) {
      expect(
        await ask(ca.socket, 'call.signal', { callId: call.id, data }),
      ).toMatchObject({ ok: false });
    }
  });

  it('"Who can call me" is set over settings.update and refuses what it does not know', async () => {
    const [a, b] = await Promise.all(['cy', 'di'].map(person));
    const { ca, cb } = await befriend(a, b);
    expect(
      await ask(cb.socket, 'settings.update', { callPolicy: 'sometimes' }),
    ).toMatchObject({ ok: false });
    expect(
      await ask(cb.socket, 'settings.update', { callPolicy: 'nobody' }),
    ).toMatchObject({ ok: true });
    expect(await ask(ca.socket, 'call.start', { userId: b.id })).toEqual({
      ok: false,
      error: "Can't call this person.",
    });
    expect(cb.events.some((e) => e.name === 'call.incoming')).toBe(false);
  });

  it('rings the callee device by push, and clears it when the caller gives up', async () => {
    const [a, b] = await Promise.all(['eli', 'fin'].map(person));
    const { ca } = await befriend(a, b);
    const token = `fcm-token-fin-${suffix}-0123456789`;
    const put = await api(t.base, b.cookie, '/notifications/device', {
      method: 'PUT',
      body: JSON.stringify({ token }),
    });
    expect(put.status).toBe(204);
    const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
    const pushed = (type: string) =>
      devices.sent.find((p) => p.token === token && p.data.type === type);
    for (let i = 0; i < 100 && !pushed('call'); i++) {
      await pause(20);
    }
    expect(pushed('call')?.data).toEqual({
      type: 'call',
      callId: `${call.id}`,
      name: a.username,
    });
    await ask(ca.socket, 'call.end', { callId: call.id });
    for (let i = 0; i < 100 && !pushed('call.end'); i++) {
      await pause(20);
    }
    expect(pushed('call.end')?.data).toEqual({
      type: 'call.end',
      callId: `${call.id}`,
    });
  });

  it('lists your calls from your side, until you clear the chat', async () => {
    const [a, b, c] = await Promise.all(['ivo', 'jud', 'kip'].map(person));
    const { ca, cb, chatId } = await befriend(a, b);
    const first = await ask(ca.socket, 'call.start', { userId: b.id });
    const during = await ask(ca.socket, 'calls.list', {});
    expect(during.calls).toEqual([]);
    await ask(cb.socket, 'call.accept', { callId: first.call.id });
    await ask(ca.socket, 'call.end', { callId: first.call.id });
    const second = await ask(ca.socket, 'call.start', { userId: b.id });
    await ask(ca.socket, 'call.end', { callId: second.call.id });

    const mine = await ask(ca.socket, 'calls.list', {});
    expect(mine.calls).toMatchObject([
      { id: second.call.id, chatId, way: 'out', person: { Id: b.id } },
      { id: first.call.id, chatId, way: 'out', person: { Id: b.id } },
    ]);
    const theirs = await ask(cb.socket, 'calls.list', {});
    expect(theirs.calls).toMatchObject([
      { id: second.call.id, way: 'missed', person: { Id: a.id } },
      { id: first.call.id, way: 'in', person: { Id: a.id } },
    ]);
    expect(theirs.calls[0].person).not.toHaveProperty('email');
    const cc = await open(c);
    expect((await ask(cc.socket, 'calls.list', {})).calls).toEqual([]);

    await ask(cb.socket, 'chat.state', { chatIds: [chatId], clear: true });
    expect((await ask(cb.socket, 'calls.list', {})).calls).toEqual([]);
    expect((await ask(ca.socket, 'calls.list', {})).calls).toHaveLength(2);
  });

  it('a call both phones walk away from ends as failed', async () => {
    const [a, b] = await Promise.all(['gil', 'hub'].map(person));
    const { ca, cb } = await befriend(a, b);
    const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
    await ask(cb.socket, 'call.accept', { callId: call.id });
    ca.socket.disconnect();
    cb.socket.disconnect();
    await pause(900);
    expect(await calls.get(call.id)).toMatchObject({
      state: 'ended',
      reason: 'failed',
    });
  });

  it('a call whose apps both died ends, though both people are online again', async () => {
    const a = await person('diesa');
    const b = await person('diesb');
    const { ca, cb } = await befriend(a, b);
    const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
    await ask(cb.socket, 'call.accept', { callId: call.id });

    ca.socket.disconnect();
    cb.socket.disconnect();
    const again = await open(a);
    await open(b);
    await pause(700);

    expect(await calls.get(call.id)).toMatchObject({
      state: 'ended',
      reason: 'failed',
    });
    const next = await ask(again.socket, 'call.start', { userId: b.id });
    expect(next.call).toMatchObject({ state: 'ringing' });
  });

  it('a call goes on when its phones reconnect and ask for it', async () => {
    const a = await person('backa');
    const b = await person('backb');
    const { ca, cb } = await befriend(a, b);
    const { call } = await ask(ca.socket, 'call.start', { userId: b.id });
    await ask(cb.socket, 'call.accept', { callId: call.id });

    ca.socket.disconnect();
    cb.socket.disconnect();
    const again = await open(a);
    await ask(again.socket, 'call.get', { callId: call.id });
    await pause(700);

    expect(await calls.get(call.id)).toMatchObject({ state: 'active' });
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

  it('answers many people calling at the same moment', async () => {
    const pairs = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const [a, b] = await Promise.all([
          person(`rush_a${i}`),
          person(`rush_b${i}`),
        ]);
        return { ...(await befriend(a, b)), b };
      }),
    );
    const started = await Promise.all(
      pairs.map(({ ca, b }) => ask(ca.socket, 'call.start', { userId: b.id })),
    );
    expect(started.map((s) => s.error)).toEqual(pairs.map(() => undefined));
  });
});
