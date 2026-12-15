import { randomUUID } from 'crypto';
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

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// The app reads this when it loads (inside startApp), so a short grace keeps the test quick.
process.env.PRESENCE_GRACE_MS = '400';

/** Privacy and last seen (product-spec.md §5.4; architecture.md §6.1). */
describe('privacy and last seen', () => {
  let t: TestApp;
  const sockets: { socket: { disconnect(): void } }[] = [];
  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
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
    return { ca, cb };
  };
  const presence = (c: Awaited<ReturnType<typeof open>>) =>
    c.events.filter((e) => e.name === 'presence').map((e) => e.data);

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  it('starts with the defaults, changes them, and refuses nonsense', async () => {
    const me = await open(await register(t.base, 'pat.privacy'));
    const first = await ask(me.socket, 'settings.get', {});
    expect(first.settings).toMatchObject({
      lastSeenVisibility: 'contacts',
      photoVisibility: 'everyone',
      groupAddPolicy: 'contacts',
    });
    const changed = await ask(me.socket, 'settings.update', {
      lastSeenVisibility: 'nobody',
      groupAddPolicy: 'everyone',
    });
    expect(changed.settings).toMatchObject({
      lastSeenVisibility: 'nobody',
      photoVisibility: 'everyone',
      groupAddPolicy: 'everyone',
    });
    for (const bad of [
      { lastSeenVisibility: 'friends' },
      { groupAddPolicy: 'nobody' },
    ]) {
      expect((await ask(me.socket, 'settings.update', bad)).ok).toBe(false);
    }
  });

  it('only lets contacts add you to a group, unless you choose Everyone', async () => {
    const owner = await register(t.base, 'gina.owner');
    const friend = await register(t.base, 'finn.friend');
    const stranger = await register(t.base, 'sue.stranger');
    const open1 = await register(t.base, 'olly.open');
    const { ca } = await befriend(owner, friend);
    const refused = await ask(ca.socket, 'group.create', {
      title: 'Nope',
      memberIds: [friend.id, stranger.id],
    });
    expect(refused.error).toBe("Some of those people can't be added.");
    // Choosing Everyone lets a stranger be added too.
    const o = await open(open1);
    await ask(o.socket, 'settings.update', { groupAddPolicy: 'everyone' });
    const s = await open(stranger);
    await ask(s.socket, 'settings.update', { groupAddPolicy: 'everyone' });
    const made = await ask(ca.socket, 'group.create', {
      title: 'Open house',
      memberIds: [friend.id, stranger.id, open1.id],
    });
    expect(made.error).toBeUndefined();
    const extra = await register(t.base, 'xena.closed');
    const added = await ask(ca.socket, 'group.add', {
      chatId: made.chat.id,
      userIds: [extra.id],
    });
    expect(added.error).toBe("Some of those people can't be added.");
  });

  it('shows last seen to contacts only after a grace period, and not to people who hide theirs', async () => {
    const ann = await register(t.base, 'ann.seen');
    const bo = await register(t.base, 'bo.seen');
    const { ca, cb } = await befriend(ann, bo);
    // Bo drops and comes back within the grace period: nobody hears anything.
    const before = presence(ca).length;
    cb.socket.disconnect();
    await pause(100);
    const bo2 = await open(bo);
    await pause(500);
    expect(presence(ca)).toHaveLength(before);
    expect(
      (await ask(ca.socket, 'presence.get', { userId: bo.id })).online,
    ).toBe(true);

    // A real exit is announced after the grace period, with the time.
    bo2.socket.disconnect();
    await pause(150);
    expect(presence(ca)).toHaveLength(before);
    await pause(700);
    expect(presence(ca).at(-1)).toMatchObject({ userId: bo.id, online: false });
    const seen = await ask(ca.socket, 'presence.get', { userId: bo.id });
    expect(seen.online).toBe(false);
    expect(new Date(seen.lastSeenAt).getTime()).toBeGreaterThan(
      Date.now() - 5000,
    );

    // If you hide yours, you can't see theirs either.
    await ask(ca.socket, 'settings.update', { lastSeenVisibility: 'nobody' });
    expect(await ask(ca.socket, 'presence.get', { userId: bo.id })).toEqual({
      ok: true,
    });
  });

  it('keeps strangers from seeing your last seen', async () => {
    const a = await open(await register(t.base, 'una.seen'));
    const b = await register(t.base, 'vic.seen');
    expect(await ask(a.socket, 'presence.get', { userId: b.id })).toEqual({
      ok: true,
    });
  });

  it('hides your photo from people in your chats when you choose Nobody', async () => {
    const ann = await register(t.base, 'pia.photo');
    const bo = await register(t.base, 'quin.photo');
    const form = new FormData();
    form.append(
      'avatar',
      new Blob([Buffer.from(PNG, 'base64')], { type: 'image/png' }),
      'a.png',
    );
    const up = await fetch(`${t.base}/api/users/me/avatar`, {
      method: 'POST',
      headers: { cookie: ann.cookie },
      body: form,
    });
    expect(up.status).toBeLessThan(300);
    const { ca, cb } = await befriend(ann, bo);
    const photoOf = async () =>
      (
        await ask(cb.socket, 'chats.list', { folder: 'main' })
      ).chats[0].members.find((m: any) => m.Id === ann.id).avatarUrl;
    expect(await photoOf()).toContain('/api/uploads/avatars/');
    await ask(ca.socket, 'settings.update', { photoVisibility: 'nobody' });
    expect(await photoOf()).toBeNull();
  });
});
