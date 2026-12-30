import { randomUUID } from 'crypto';
import {
  Account,
  api,
  ask,
  connect,
  pause,
  register,
  openToGroups,
  startApp,
  TestApp,
} from './helpers';

/** Message requests and blocking (product-spec.md §2.3, §5.2; architecture.md §9). */
describe('message requests and blocking', () => {
  let t: TestApp;
  const sockets: { socket: { disconnect(): void } }[] = [];
  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  const send = (
    c: Awaited<ReturnType<typeof open>>,
    toUserId: number,
    text: string,
  ) =>
    ask(c.socket, 'message.send', {
      toUserId,
      text,
      clientMessageId: randomUUID(),
    });
  const ids = (list: { chats: { id: number }[] }) =>
    list.chats.map((c) => c.id);

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  it('puts a stranger’s first message in Message requests, not the main list', async () => {
    const stranger = await register(t.base, 'sam.stranger');
    const me = await register(t.base, 'ana.request');
    const s = await open(stranger);
    const m = await open(me);
    const sent = await send(s, me.id, 'hi, we have not met');

    expect(ids(await ask(m.socket, 'chats.list', {}))).not.toContain(
      sent.chatId,
    );
    const requests = await ask(m.socket, 'chats.list', { folder: 'requests' });
    expect(ids(requests)).toEqual([sent.chatId]);
    expect(requests.chats[0].me.status).toBe('request');
    expect((await ask(m.socket, 'chats.folders')).requests.count).toBe(1);
    // The sender's own list is normal.
    expect(ids(await ask(s.socket, 'chats.list', {}))).toContain(sent.chatId);
    // The request gets no push-style notice and doesn't read for the sender.
    await pause(150);
    expect(m.events.some((e) => e.name === 'notify')).toBe(false);
    await ask(m.socket, 'chat.open', { chatId: sent.chatId });
    const after = await ask(s.socket, 'chats.list', {});
    expect(
      after.chats.find((c: any) => c.id === sent.chatId).receipts.readUpTo,
    ).toBe(0);
  });

  it('shows the sender delivered, never read, while a request waits, and read once it is answered', async () => {
    const [a, b] = await Promise.all(
      ['dee.sends', 'eli.waits'].map((n) => register(t.base, n)),
    );
    const [sa, sb] = await Promise.all([a, b].map(open));
    const { chatId, message } = await send(sa, b.id, 'hello eli');
    const receipts = async () =>
      (await ask(sa.socket, 'chat.get', { chatId })).chat.receipts;
    expect(await receipts()).toEqual({ deliveredUpTo: 0, readUpTo: 0 });

    await ask(sb.socket, 'chat.delivered', { chatId, upTo: message.id });
    // Looking at it, or trying to mark it read, tells the sender nothing more.
    await ask(sb.socket, 'chat.open', { chatId });
    await ask(sb.socket, 'chat.read', { chatId, upTo: message.id });
    await pause(150);
    const told = () =>
      sa.events
        .filter((e) => e.name === 'update' && e.data.type === 'receipt')
        .map((e) => e.data.data);
    expect(told()).toEqual([
      { chatId, deliveredUpTo: message.id, readUpTo: 0 },
    ]);
    expect(await receipts()).toEqual({
      deliveredUpTo: message.id,
      readUpTo: 0,
    });
    const info = await ask(sa.socket, 'message.info', {
      messageId: message.id,
    });
    expect(info.entries).toMatchObject([{ delivered: true, read: false }]);

    await send(sb, a.id, 'hi dee');
    await pause(150);
    expect(told().at(-1).readUpTo).toBeGreaterThanOrEqual(message.id);
  });

  it('accepts a request into the main list, and replying also accepts', async () => {
    const a = await register(t.base, 'amy.stranger');
    const b = await register(t.base, 'bo.accepts');
    const c = await register(t.base, 'cy.stranger');
    const d = await register(t.base, 'di.replies');
    const [sa, sb, sc, sd] = await Promise.all([a, b, c, d].map(open));
    const first = await send(sa, b.id, 'hello bo');
    await ask(sb.socket, 'chat.state', {
      chatIds: [first.chatId],
      accept: true,
    });
    expect(ids(await ask(sb.socket, 'chats.list', {}))).toContain(first.chatId);
    expect((await ask(sb.socket, 'chats.folders')).requests.count).toBe(0);

    const second = await send(sc, d.id, 'hello di');
    await send(sd, c.id, 'hi cy');
    expect(ids(await ask(sd.socket, 'chats.list', {}))).toContain(
      second.chatId,
    );
    expect(
      ids(await ask(sd.socket, 'chats.list', { folder: 'requests' })),
    ).toEqual([]);
  });

  it('tells the sender their request waits, until it is accepted or answered', async () => {
    const [a, b, c] = await Promise.all(
      ['ada.waits', 'ben.accepts', 'cat.answers'].map((n) =>
        register(t.base, n),
      ),
    );
    const [sa, sb, sc] = await Promise.all([a, b, c].map(open));
    const waiting = async (client: typeof sa, chatId: number) =>
      (await ask(client.socket, 'chat.get', { chatId })).chat.me
        .awaitingAcceptance;
    const told = (chatId: number) =>
      sa.events
        .filter(
          (e) =>
            e.name === 'update' &&
            e.data.type === 'chat.state' &&
            e.data.data.chatId === chatId,
        )
        .map((e) => e.data.data.me.awaitingAcceptance);

    const first = (await send(sa, b.id, 'hello ben')).chatId;
    const second = (await send(sa, c.id, 'hello cat')).chatId;
    expect(await waiting(sa, first)).toBe(true);
    expect(await waiting(sb, first)).toBe(false);
    // Deleting it says nothing to the sender.
    await ask(sb.socket, 'chat.state', { chatIds: [first], delete: true });
    await pause(150);
    expect(told(first)).toEqual([]);
    expect(await waiting(sa, first)).toBe(true);

    await ask(sb.socket, 'chat.state', { chatIds: [first], accept: true });
    await send(sc, a.id, 'hi ada');
    await pause(150);
    expect(told(first)).toEqual([false]);
    expect(told(second)).toEqual([false]);
    expect(await waiting(sa, second)).toBe(false);
  });

  it('with message requests off, strangers go straight to the main list, but not people you blocked', async () => {
    const me = await register(t.base, 'ora.open');
    const stranger = await register(t.base, 'sid.stranger');
    const early = await register(t.base, 'eli.early');
    const pest = await register(t.base, 'pip.blocked');
    const [ms, ss, es, ps] = await Promise.all(
      [me, stranger, early, pest].map(open),
    );
    const settings = (await ask(ms.socket, 'settings.get', {})).settings;
    expect(settings.messageRequests).toBe(true);
    const before = await send(es, me.id, 'before');
    const refused = await ask(ms.socket, 'settings.update', {
      messageRequests: 'off',
    });
    expect(refused.ok).toBe(false);
    const changed = await ask(ms.socket, 'settings.update', {
      messageRequests: false,
    });
    expect(changed.settings.messageRequests).toBe(false);

    await ask(ms.socket, 'user.block', { userId: pest.id });
    const sent = await send(ss, me.id, 'hello ora');
    await send(ps, me.id, 'let me in');
    const main = await ask(ms.socket, 'chats.list', {});
    expect(ids(main)).toEqual([sent.chatId]);
    expect(main.chats[0].unreadCount).toBe(1);
    const theirs = await ask(ss.socket, 'chat.get', { chatId: sent.chatId });
    expect(theirs.chat.me.awaitingAcceptance).toBe(false);
    // Contacts at once: a notice, and each other's presence.
    await pause(150);
    expect(ms.events.filter((e) => e.name === 'notify')).toHaveLength(1);
    const online = (c: typeof ms) =>
      c.events
        .filter((e) => e.name === 'presenceBatch')
        .flatMap((e) => e.data as number[]);
    expect(online(ms)).toEqual([stranger.id]);
    expect(online(ss)).toEqual([me.id]);
    // What was already waiting still waits.
    expect(
      ids(await ask(ms.socket, 'chats.list', { folder: 'requests' })),
    ).toEqual([before.chatId]);
  });

  it('deletes a request quietly, and a new message brings it back', async () => {
    const s = await register(t.base, 'dex.stranger');
    const me = await register(t.base, 'eve.deletes');
    const [ss, ms] = await Promise.all([s, me].map(open));
    const first = await send(ss, me.id, 'one');
    await ask(ms.socket, 'chat.state', {
      chatIds: [first.chatId],
      delete: true,
    });
    expect(
      ids(await ask(ms.socket, 'chats.list', { folder: 'requests' })),
    ).toEqual([]);
    // They aren't told: no read tick.
    const sent = await ask(ss.socket, 'chats.list', {});
    expect(
      sent.chats.find((c: any) => c.id === first.chatId).receipts.readUpTo,
    ).toBe(0);
    await send(ss, me.id, 'two');
    expect(
      ids(await ask(ms.socket, 'chats.list', { folder: 'requests' })),
    ).toEqual([first.chatId]);
  });

  it('never delivers a blocked person’s messages, and they see one tick', async () => {
    const blocker = await register(t.base, 'bea.blocker');
    const pest = await register(t.base, 'pete.blocked');
    const [bs, ps] = await Promise.all([blocker, pest].map(open));
    const chat = (await send(bs, pest.id, 'hi pete')).chatId;
    await ask(ps.socket, 'chat.state', { chatIds: [chat], accept: true });
    await ask(bs.socket, 'user.block', { userId: pest.id });
    expect(
      (await ask(bs.socket, 'blocks.list')).blocked.map((u: any) => u.Id),
    ).toEqual([pest.id]);

    const before = bs.events.length;
    const sent = await send(ps, blocker.id, 'let me in');
    expect(sent.message.text).toBe('let me in');
    await pause(150);
    expect(
      bs.events
        .slice(before)
        .some((e) => e.name === 'notify' || e.data?.type === 'message.new'),
    ).toBe(false);
    const page = await ask(bs.socket, 'chat.open', { chatId: chat });
    expect(page.messages.map((m: any) => m.text)).toEqual(['hi pete']);
    const mine = (await ask(bs.socket, 'chats.list', {})).chats.find(
      (c: any) => c.id === chat,
    );
    expect(mine.unreadCount).toBe(0);
    expect(mine.me.blocked).toBe(true);
    const theirs = (await ask(ps.socket, 'chats.list', {})).chats.find(
      (c: any) => c.id === chat,
    );
    expect(theirs.receipts.deliveredUpTo).toBeLessThan(sent.message.id);

    // The blocker can't write to them either, until they unblock.
    const refused = await send(bs, pest.id, 'ha');
    expect(refused.error).toMatch(/Unblock/);
    await ask(bs.socket, 'user.unblock', { userId: pest.id });
    expect((await send(bs, pest.id, 'peace')).error).toBeUndefined();
    const reopened = await ask(bs.socket, 'chat.open', { chatId: chat });
    expect(reopened.messages.map((m: any) => m.text)).toEqual([
      'peace',
      'hi pete',
    ]);
  });

  it('never shows someone who blocked you what you edit afterwards', async () => {
    const blocker = await register(t.base, 'eda.blocker');
    const pest = await register(t.base, 'eli.blocked');
    const [bs, ps] = await Promise.all([blocker, pest].map(open));
    const chat = (await send(bs, pest.id, 'hi eli')).chatId;
    await ask(ps.socket, 'chat.state', { chatIds: [chat], accept: true });
    const sent = await send(ps, blocker.id, 'harmless');
    await ask(bs.socket, 'message.send', {
      chatId: chat,
      text: 'what?',
      clientMessageId: randomUUID(),
      replyToMessageId: sent.message.id,
    });
    await ask(bs.socket, 'user.block', { userId: pest.id });

    const before = bs.events.length;
    const edited = await ask(ps.socket, 'message.edit', {
      messageId: sent.message.id,
      text: 'an insult',
    });
    expect(edited.message.text).toBe('an insult');
    await pause(150);
    expect(JSON.stringify(bs.events.slice(before))).not.toContain('insult');
    const page = await ask(bs.socket, 'chat.open', { chatId: chat });
    expect(page.messages.map((m: any) => m.text)).toEqual(['what?', 'hi eli']);
    // Not in a quote of it either.
    expect(page.messages[0].replyTo.excerpt).toBeNull();
    const listed = await ask(bs.socket, 'chats.list', {});
    expect(JSON.stringify(listed)).not.toContain('insult');
  });

  it('turns a request from someone you block into nothing, hides them from search and refuses group adds', async () => {
    const me = await register(t.base, 'fay.guard');
    const troll = await register(t.base, 'troll.guard');
    const friend = await register(t.base, 'gus.friend');
    const extra = await register(t.base, 'hal.friend');
    const [ms, ts, fs] = await Promise.all([me, troll, friend].map(open));
    const request = await send(ts, me.id, 'psst');
    await ask(ms.socket, 'user.block', { userId: troll.id });
    expect(
      ids(await ask(ms.socket, 'chats.list', { folder: 'requests' })),
    ).toEqual([]);

    const found = await (
      await api(t.base, me.cookie, '/users/search?q=troll.guard')
    ).json();
    expect(found).toEqual([]);

    // Someone who blocked you can't be added to your group.
    await send(fs, me.id, 'we are friends');
    await openToGroups(t.base, friend, extra);
    const group = await ask(ts.socket, 'group.create', {
      title: 'Mean club',
      memberIds: [friend.id, extra.id],
    });
    expect(group.error).toBeUndefined();
    const refused = await ask(ts.socket, 'group.add', {
      chatId: group.chat.id,
      userIds: [me.id],
    });
    expect(refused.error).toBe("Some of those people can't be added.");
    // Accepting the old request anyway shares no presence with the person you blocked.
    await ask(ms.socket, 'chat.state', {
      chatIds: [request.chatId],
      accept: true,
    });
    await pause(150);
    expect(
      ms.events.filter((e) => e.name === 'presenceBatch').flat(2),
    ).not.toContain(troll.id);
  });

  it('leaves the chat where it was in the list when a blocked person writes', async () => {
    const me = await register(t.base, 'uma.order');
    const blocked = await register(t.base, 'vic.order');
    const friend = await register(t.base, 'wes.order');
    const [m, v, w] = [await open(me), await open(blocked), await open(friend)];
    const old = await send(v, me.id, 'old news');
    const recent = await send(w, me.id, 'hello');
    for (const { chatId } of [old, recent]) {
      await ask(m.socket, 'chat.state', { chatIds: [chatId], accept: true });
    }
    const listed = async (c: typeof m) =>
      (await ask(c.socket, 'chats.list', {})).chats;
    const before = await listed(m);
    expect(before.map((c: any) => c.id)).toEqual([recent.chatId, old.chatId]);

    await ask(m.socket, 'user.block', { userId: blocked.id });
    await send(v, me.id, 'one');
    const { message } = await send(v, me.id, 'two');
    const after = await listed(m);
    expect(after.map((c: any) => c.id)).toEqual([recent.chatId, old.chatId]);
    expect(after[1].lastActivityAt).toBe(before[1].lastActivityAt);
    expect(after[1].lastMessage.text).toBe('old news');
    // For the sender it is activity like any other.
    expect((await listed(v))[0].lastActivityAt).toBe(message.createdAt);

    // Unblocking brings nothing back; the next message moves the chat up again.
    await ask(m.socket, 'user.unblock', { userId: blocked.id });
    expect((await listed(m)).map((c: any) => c.id)).toEqual([
      recent.chatId,
      old.chatId,
    ]);
    await send(v, me.id, 'friends again');
    expect((await listed(m)).map((c: any) => c.id)).toEqual([
      old.chatId,
      recent.chatId,
    ]);
  });

  it('keeps a deleted chat deleted, and an archived one read, when a blocked person writes', async () => {
    const [me, gone, kept] = await Promise.all(
      ['zia.deletes', 'jay.gone', 'kai.kept'].map((n) => register(t.base, n)),
    );
    const [ms, gs, ks] = await Promise.all([me, gone, kept].map(open));
    const deleted = (await send(ms, gone.id, 'hi')).chatId;
    const archived = (await send(ms, kept.id, 'hi')).chatId;
    await ask(gs.socket, 'chat.state', { chatIds: [deleted], accept: true });
    await ask(ks.socket, 'chat.state', { chatIds: [archived], accept: true });
    await ask(ms.socket, 'user.block', { userId: gone.id });
    await ask(ms.socket, 'user.block', { userId: kept.id });
    await ask(ms.socket, 'chat.state', { chatIds: [deleted], delete: true });
    await ask(ms.socket, 'chat.state', { chatIds: [archived], archive: true });

    await send(gs, me.id, 'hello?');
    await send(ks, me.id, 'hello?');
    expect(ids(await ask(ms.socket, 'chats.list', {}))).toEqual([]);
    expect((await ask(ms.socket, 'chats.folders')).archived).toEqual({
      count: 1,
      unread: 0,
    });
    // Unblocked, the next message brings it back.
    await ask(ms.socket, 'user.unblock', { userId: gone.id });
    await send(gs, me.id, 'thanks');
    expect(ids(await ask(ms.socket, 'chats.list', {}))).toEqual([deleted]);
  });

  it('refuses a new group with someone who blocked its creator', async () => {
    const [me, pest, extra] = await Promise.all(
      ['lea.guard', 'max.pest', 'nia.extra'].map((n) => register(t.base, n)),
    );
    const [ms, ps] = await Promise.all([me, pest].map(open));
    const { chatId } = await send(ms, pest.id, 'hi');
    await ask(ps.socket, 'chat.state', { chatIds: [chatId], accept: true });
    await openToGroups(t.base, extra);
    await ask(ms.socket, 'user.block', { userId: pest.id });
    const refused = await ask(ps.socket, 'group.create', {
      title: 'Got you',
      memberIds: [me.id, extra.id],
    });
    expect(refused.error).toBe("Some of those people can't be added.");
  });
});
