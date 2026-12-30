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
  const open = async (account: Account, auth = {}) => {
    const client = await connect(t.base, account, auth);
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
      theme: 'system',
      textSize: 'default',
    });
    const changed = await ask(me.socket, 'settings.update', {
      lastSeenVisibility: 'nobody',
      groupAddPolicy: 'everyone',
      theme: 'dark',
      textSize: 'large',
    });
    expect(changed.settings).toMatchObject({
      theme: 'dark',
      textSize: 'large',
      lastSeenVisibility: 'nobody',
      photoVisibility: 'everyone',
      groupAddPolicy: 'everyone',
    });
    for (const bad of [
      { lastSeenVisibility: 'friends' },
      { groupAddPolicy: 'nobody' },
      { theme: 'sepia' },
      { textSize: 'huge' },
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

    // Nor anywhere else it travels: messages, the profile, search, and later changes.
    const chatId = (await ask(cb.socket, 'chats.list', { folder: 'main' }))
      .chats[0].id;
    const page = await ask(cb.socket, 'messages.page', { chatId });
    const profile = async (cookie: string) =>
      (await api(t.base, cookie, `/users/${ann.id}/profile`)).json();
    expect(page.messages.length).toBeGreaterThan(0);
    for (const message of page.messages) {
      expect(message.sender.avatarUrl).toBeNull();
    }
    expect((await profile(bo.cookie)).avatarUrl).toBeNull();
    expect((await profile(ann.cookie)).avatarUrl).toContain('/avatars/');
    const updated = once(cb.socket, 'userUpdated');
    await api(t.base, ann.cookie, '/users/me', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Pia' }),
    });
    expect(await updated).toMatchObject({
      displayName: 'Pia',
      avatarUrl: null,
    });

    // Contacts: someone you share a chat with sees it again, at once; a stranger doesn't.
    const shown = once(cb.socket, 'userUpdated');
    await ask(ca.socket, 'settings.update', { photoVisibility: 'contacts' });
    expect((await shown).avatarUrl).toContain('/avatars/');
    const stranger = await register(t.base, 'sid.photo');
    expect((await profile(bo.cookie)).avatarUrl).toContain('/avatars/');
    expect((await profile(stranger.cookie)).avatarUrl).toBeNull();
  });

  it('hides and shows your online status at once, both ways', async () => {
    const hal = await register(t.base, 'hal.hide');
    const ivo = await register(t.base, 'ivo.hide');
    const { ca, cb } = await befriend(hal, ivo);
    const gone = once(cb.socket, 'presence');
    const mine = once(ca.socket, 'onlineUsers');
    await ask(ca.socket, 'settings.update', { lastSeenVisibility: 'nobody' });
    // Not online, and nothing about when.
    expect(await gone).toEqual({ userId: hal.id, online: false });
    expect(await mine).toEqual([]);

    const back = once(cb.socket, 'presence');
    const again = once(ca.socket, 'onlineUsers');
    await ask(ca.socket, 'settings.update', { lastSeenVisibility: 'contacts' });
    expect(await back).toEqual({ userId: hal.id, online: true });
    expect(await again).toEqual([ivo.id]);
  });

  describe('presence.watch', () => {
    const watching = (account: Account) => open(account, { presence: 'watch' });
    const watch = (c: Awaited<ReturnType<typeof open>>, ...userIds: number[]) =>
      ask(c.socket, 'presence.watch', { userIds });

    it('tells a watching connection only about the people it watches', async () => {
      const ada = await register(t.base, 'ada.watch');
      const ben = await register(t.base, 'ben.watch');
      const cal = await register(t.base, 'cal.watch');
      const { ca, cb } = await befriend(ada, ben);
      const { cb: cc } = await befriend(ada, cal);
      const w = await watching(ada);
      expect(w.events.some((e) => e.name === 'onlineUsers')).toBe(false);
      expect((await watch(w, ben.id)).presence).toEqual([
        { userId: ben.id, online: true, lastSeenAt: null },
      ]);

      // Both leave: this connection hears about Ben alone, the older kind about both.
      cb.socket.disconnect();
      cc.socket.disconnect();
      await pause(100);
      // Within the grace period nobody has left yet.
      expect((await watch(w, ben.id)).presence[0].online).toBe(true);
      await pause(800);
      expect(presence(w)).toEqual([
        {
          userId: ben.id,
          online: false,
          lastSeenAt: expect.any(String),
        },
      ]);
      expect(
        presence(ca)
          .map((p) => p.userId)
          .sort(),
      ).toEqual([ben.id, cal.id].sort());
      const [asked] = (await watch(w, ben.id)).presence;
      expect(asked).toEqual(presence(w)[0]);

      // Back again, then no longer watched.
      const back = once(w.socket, 'presence');
      const ben2 = await open(ben);
      expect(await back).toEqual({ userId: ben.id, online: true });
      await ask(w.socket, 'presence.unwatch', { userIds: [ben.id] });
      ben2.socket.disconnect();
      await pause(900);
      expect(presence(w)).toHaveLength(2);
    });

    it('says nothing about strangers, until they become contacts', async () => {
      const dee = await register(t.base, 'dee.watch');
      const eli = await register(t.base, 'eli.watch');
      const w = await watching(dee);
      expect(await watch(w, eli.id, dee.id)).toEqual({
        ok: true,
        presence: [],
      });
      const early = await open(eli);
      early.socket.disconnect();
      await pause(900);
      expect(presence(w)).toEqual([]);

      const changed = once(w.socket, 'presence.changed');
      await befriend(dee, eli);
      await changed;
      expect((await watch(w, eli.id)).presence).toEqual([
        { userId: eli.id, online: true, lastSeenAt: null },
      ]);
    });

    it('stops at once when someone hides their last seen or blocks you', async () => {
      const fay = await register(t.base, 'fay.watch');
      const gus = await register(t.base, 'gus.watch');
      const { cb } = await befriend(fay, gus);
      const w = await watching(fay);
      await watch(w, gus.id);
      const hidden = once(w.socket, 'presence');
      await ask(cb.socket, 'settings.update', { lastSeenVisibility: 'nobody' });
      expect(await hidden).toEqual({ userId: gus.id, online: false });
      expect((await watch(w, gus.id)).presence).toEqual([]);
      const shown = once(w.socket, 'presence');
      await ask(cb.socket, 'settings.update', {
        lastSeenVisibility: 'contacts',
      });
      expect(await shown).toEqual({ userId: gus.id, online: true });

      const changed = once(w.socket, 'presence.changed');
      await ask(cb.socket, 'user.block', { userId: fay.id });
      await changed;
      expect((await watch(w, gus.id)).presence).toEqual([]);
      const heard = presence(w).length;
      cb.socket.disconnect();
      await pause(900);
      expect(presence(w)).toHaveLength(heard);
    });

    it('refuses to watch more than 500 people, over several requests too', async () => {
      const w = await watching(await register(t.base, 'hugo.watch'));
      const ids = Array.from({ length: 501 }, (_, i) => 900_000 + i);
      expect((await watch(w, ...ids)).ok).toBe(false);
      expect((await watch(w, ...ids.slice(1))).ok).toBe(true);
      expect((await watch(w, ids[0])).ok).toBe(false);
      expect((await watch(w, ids[1])).ok).toBe(true);
    });
  });

  it('ends every device on the last of several settings changed at once', async () => {
    const me = await register(t.base, 'quin.settings');
    const [desk, phone] = [await open(me), await open(me)];
    for (let round = 0; round < 10; round++) {
      const on = round % 2 === 1;
      await Promise.all([
        ask(desk.socket, 'settings.update', { readReceipts: on }),
        ask(desk.socket, 'settings.update', { theme: on ? 'dark' : 'light' }),
        ask(phone.socket, 'settings.update', { notifyPreviews: on }),
        ask(phone.socket, 'settings.update', { notifySounds: on }),
      ]);
      await pause(50);
      const wanted = {
        readReceipts: on,
        theme: on ? 'dark' : 'light',
        notifyPreviews: on,
        notifySounds: on,
      };
      for (const device of [desk, phone]) {
        expect(
          device.events.filter((e) => e.name === 'settings').at(-1).data,
        ).toMatchObject(wanted);
      }
    }
  });
});
