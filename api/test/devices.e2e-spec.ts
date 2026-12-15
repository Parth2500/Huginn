import { randomUUID } from 'crypto';
import {
  Account,
  accept,
  api,
  ask,
  connect,
  once,
  pause,
  register,
  signIn,
  startApp,
  TestApp,
} from './helpers';

/** Signed-in devices and "Keep chats archived" (product-spec.md §7). */
describe('devices and settings', () => {
  let t: TestApp;
  const sockets: { socket: { disconnect(): void } }[] = [];
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  it('lists your devices, flags this one, and signs the others out', async () => {
    const me = await register(t.base, 'dev.me');
    const other = (await signIn(t.base, 'devme@e2e.test')).cookie;
    const third = (await signIn(t.base, 'devme@e2e.test')).cookie;
    const stranger = await register(t.base, 'dev.stranger');

    const list = await (await api(t.base, other, '/auth/sessions')).json();
    expect(list).toHaveLength(3);
    expect(list.filter((s: any) => s.current)).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('tokenHash');

    // Someone else's session can't be ended.
    const mine = list.find((s: any) => !s.current).id;
    const refused = await api(
      t.base,
      stranger.cookie,
      `/auth/sessions/${mine}`,
      {
        method: 'DELETE',
      },
    );
    expect(refused.status).toBe(404);

    // The socket of a device that gets signed out closes at once.
    const c = await connect(t.base, { ...me, cookie: third });
    sockets.push(c);
    const gone = once(c.socket, 'unauthorized');
    const ended = await (
      await api(t.base, other, '/auth/sessions/others', { method: 'DELETE' })
    ).json();
    expect(ended.ended).toBe(2);
    await gone;
    expect((await api(t.base, third, '/auth/session')).status).toBe(401);
    expect((await api(t.base, other, '/auth/session')).status).toBe(200);
    expect((await api(t.base, me.cookie, '/auth/session')).status).toBe(401);

    const one = await (await api(t.base, other, '/auth/sessions')).json();
    expect(one).toHaveLength(1);
    expect(
      (
        await api(t.base, other, `/auth/sessions/${one[0].id}`, {
          method: 'DELETE',
        })
      ).status,
    ).toBe(200);
    expect((await api(t.base, other, '/auth/session')).status).toBe(401);
  });

  it('brings an archived chat back on a new message only if you turned Keep chats archived off', async () => {
    const ann: Account = await register(t.base, 'keep.ann');
    const bo: Account = await register(t.base, 'keep.bo');
    const a = await connect(t.base, ann);
    const b = await connect(t.base, bo);
    sockets.push(a, b);
    const first = await ask(a.socket, 'message.send', {
      toUserId: bo.id,
      text: 'one',
      clientMessageId: randomUUID(),
    });
    const chatId = first.message.chatId;
    await accept(b.socket, chatId);
    expect(
      (await ask(b.socket, 'settings.get', {})).settings.keepArchived,
    ).toBe(true);
    await ask(b.socket, 'chat.state', { chatIds: [chatId], archive: true });
    const say = (text: string) =>
      ask(a.socket, 'message.send', {
        chatId,
        text,
        clientMessageId: randomUUID(),
      });
    await say('two');
    let chat = (await ask(b.socket, 'chat.get', { chatId })).chat;
    expect(chat.me.archivedAt).not.toBeNull();

    expect(
      (await ask(b.socket, 'settings.update', { keepArchived: false })).settings
        .keepArchived,
    ).toBe(false);
    const heard = once(b.socket, 'update');
    await say('three');
    await heard;
    await pause(100);
    chat = (await ask(b.socket, 'chat.get', { chatId })).chat;
    expect(chat.me.archivedAt).toBeNull();
    expect(
      (await ask(b.socket, 'settings.update', { keepArchived: 'no' })).ok,
    ).toBe(false);
    const sendKey = await ask(b.socket, 'settings.update', {
      enterToSend: false,
    });
    expect(sendKey.settings).toMatchObject({
      enterToSend: false,
      keepArchived: false,
    });
  });
});
