import { randomBytes, randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { DeviceSender } from '../src/notifications/device-sender';
import { PushOutcome } from '../src/notifications/push-sender';
import {
  Account,
  api,
  ask,
  connect,
  register,
  startApp,
  TestApp,
} from './helpers';

// Short, so a test can wait for someone to go offline.
process.env.PRESENCE_GRACE_MS = '400';

class FakeDeviceSender extends DeviceSender {
  sent: Record<string, string>[] = [];
  get enabled() {
    return true;
  }
  send(_token: string, data: Record<string, string>): Promise<PushOutcome> {
    this.sent.push(data);
    return Promise.resolve('sent');
  }
}

/**
 * The server's part of encrypted chats (architecture.md §7). It can't read any of it, so random
 * bytes stand in for real MLS messages.
 */
describe('encrypted chats', () => {
  let t: TestApp;
  const phone = new FakeDeviceSender();
  const open: { disconnect(): void }[] = [];
  beforeAll(async () => {
    process.env.ENCRYPTED_CHATS = 'true';
    t = await startApp((b) => b.overrideProvider(DeviceSender).useValue(phone));
  });
  afterAll(async () => {
    delete process.env.ENCRYPTED_CHATS;
    open.forEach((s) => s.disconnect());
    await t.close();
  });

  const bytes = (n = 40) => randomBytes(n).toString('base64');

  /** Someone signed in with a registered device. */
  const person = async (name: string) => {
    const account = await register(t.base, name);
    const response = await api(t.base, account.cookie, '/encryption/device', {
      method: 'PUT',
      body: JSON.stringify({ secret: randomBytes(32).toString('base64url') }),
    });
    const { id: deviceId } = (await response.json()) as { id: number };
    const c = await connect(t.base, account);
    open.push(c.socket);
    return { ...account, ...c, deviceId };
  };
  type Person = Awaited<ReturnType<typeof person>>;

  const create = (from: Person, to: Account, extra: object = {}) =>
    ask(from.socket, 'mls.create', {
      toUserId: to.id,
      groupId: randomUUID(),
      deviceIds: [(to as Person).deviceId],
      welcome: bytes(),
      groupInfo: bytes(),
      ...extra,
    });
  const send = (from: Person, chatId: number, content: object) =>
    ask(from.socket, 'message.send', {
      chatId,
      clientMessageId: randomUUID(),
      ...content,
    });
  const commit = (from: Person, chatId: number, epoch: number, extra = {}) =>
    ask(from.socket, 'mls.commit', {
      chatId,
      epoch,
      requestId: randomUUID(),
      commit: bytes(),
      groupInfo: bytes(),
      ...extra,
    });
  const synced = async (who: Person) =>
    (await ask(who.socket, 'sync', { sinceSeq: 0 })).updates as {
      type: string;
      data: any;
    }[];
  const chatIds = async (who: Person, folder: string) =>
    (await ask(who.socket, 'chats.list', { folder })).chats.map(
      (c: any) => c.id,
    );

  it('counts toward the limit on new chats', async () => {
    const eve = await person('mls.limit');
    for (let i = 0; i < 20; i++) {
      const to = await register(t.base, `mlscrowd${i}`);
      await ask(eve.socket, 'message.send', {
        toUserId: to.id,
        clientMessageId: randomUUID(),
        text: 'hi',
      });
    }
    expect(await create(eve, await person('mls.last'))).toMatchObject({
      ok: false,
      error: "You've started a lot of new chats. Try again in 3 minutes.",
    });
  });

  it('slows down a flood of key changes', async () => {
    const eve = await person('mls.flood');
    const { chat } = await create(eve, await person('mls.target'));
    const replies = await Promise.all(
      Array.from({ length: 80 }, () => commit(eve, chat.id, 0)),
    );
    expect(replies[0]).toMatchObject({ ok: true, accepted: false });
    const refused = replies.filter((reply) => !reply.ok);
    expect(refused.length).toBeGreaterThan(5);
    expect(refused[0].retryAfter).toBe(1);
  });

  it('starts a chat the other person sees with its first message, and stores no text', async () => {
    const [ann, bo] = [await person('mls.ann'), await person('mls.bo')];
    expect((ann.hello as any).encryption).toBe(true);
    const groupId = randomUUID();
    const welcome = bytes();
    const made = await create(ann, bo, { groupId, welcome });
    expect(made).toMatchObject({ ok: true, created: true });
    expect(made.chat.mls).toEqual({ groupId, epoch: 1 });
    const chatId = made.chat.id;
    // No answer came? The same request again finds the same chat.
    expect(await create(ann, bo, { groupId, welcome })).toMatchObject({
      created: true,
      chat: { id: chatId },
    });
    // A group made at the same time by the other side is of no use.
    expect(await create(bo, ann)).toMatchObject({
      created: false,
      chat: { id: chatId },
    });

    expect(await chatIds(bo, 'requests')).toEqual([]);
    expect((await synced(bo)).map((u) => u.type)).toEqual(['mls.welcome']);
    expect(await ask(bo.socket, 'mls.welcomes')).toMatchObject({
      welcomes: [{ chatId, welcome }],
    });
    await ask(bo.socket, 'mls.joined', { chatId });
    expect((await ask(bo.socket, 'mls.welcomes')).welcomes).toEqual([]);

    const ciphertext = bytes();
    const sent = await send(ann, chatId, { ciphertext, epoch: 1 });
    expect(sent.message).toMatchObject({ text: null, ciphertext });
    expect(await chatIds(bo, 'requests')).toEqual([chatId]);
    const types = (await synced(bo)).map((u) => u.type);
    expect(types).toEqual(['mls.welcome', 'chat.new', 'message.new']);

    const reply = await send(ann, chatId, {
      ciphertext: bytes(),
      epoch: 1,
      replyToMessageId: sent.message.id,
    });
    expect(reply.message.replyTo).toMatchObject({
      id: sent.message.id,
      excerpt: null,
    });
    // A device that comes online looks here for groups it isn't in.
    const groups = [{ chatId, groupId, epoch: 1 }];
    expect(await ask(ann.socket, 'mls.groups')).toMatchObject({ groups });
    expect(await ask(bo.socket, 'mls.groups')).toMatchObject({ groups });
    const rows = await t.app
      .get(DataSource)
      .query(`SELECT body FROM message WHERE "chatId" = $1`, [chatId]);
    expect(rows).toEqual([{ body: null }, { body: null }]);
  });

  it('never takes plain text in an encrypted chat, or ciphertext in a plain one', async () => {
    const [cat, dan] = [await person('mls.cat'), await person('mls.dan')];
    // Both have keys, so a plain chat can't be started behind their backs.
    const plain = (from: Person, to: Account) =>
      ask(from.socket, 'message.send', {
        toUserId: to.id,
        text: 'hello',
        clientMessageId: randomUUID(),
      });
    expect(await plain(cat, dan)).toMatchObject({ ok: false, code: 'encrypt' });
    expect(await plain(cat, cat)).toMatchObject({ ok: false, code: 'encrypt' });

    const { chat } = await create(cat, dan);
    expect(await send(cat, chat.id, { text: 'hello' })).toMatchObject({
      ok: false,
      code: 'encrypt',
    });
    expect(await plain(cat, dan)).toMatchObject({ ok: false, code: 'encrypt' });
    expect(
      await send(cat, chat.id, { text: 'x', ciphertext: bytes(), epoch: 1 }),
    ).toMatchObject({ ok: false });
    const { message } = await send(cat, chat.id, {
      ciphertext: bytes(),
      epoch: 1,
    });
    const edit = (content: object) =>
      ask(cat.socket, 'message.edit', { messageId: message.id, ...content });
    expect(await edit({ text: 'plain' })).toMatchObject({ code: 'encrypt' });
    expect(
      await ask(cat.socket, 'message.react', {
        messageId: message.id,
        emoji: '👍',
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/encrypted/) });
    const newer = bytes();
    expect((await edit({ ciphertext: newer, epoch: 1 })).message).toMatchObject(
      { ciphertext: newer, text: null },
    );
    await ask(cat.socket, 'message.delete', {
      messageIds: [message.id],
      scope: 'all',
    });
    const [row] = await t.app
      .get(DataSource)
      .query(`SELECT ciphertext FROM message WHERE id = $1`, [message.id]);
    expect(row.ciphertext).toBeNull();

    // Someone without keys still gets a plain chat, and that one stays plain.
    const eve = await register(t.base, 'mls.eve');
    const first = await plain(cat, eve);
    expect(first.ok).toBe(true);
    expect(
      (await send(cat, first.chatId, { ciphertext: bytes(), epoch: 0 })).ok,
    ).toBe(false);
    expect(await create(cat, { ...eve, deviceId: 1 } as any)).toMatchObject({
      created: false,
      chat: { mls: null },
    });
  });

  it('sends an edit once, also to someone who has not accepted yet', async () => {
    const [sue, tom] = [await person('mls.sue'), await person('mls.tom')];
    const { chat } = await create(sue, tom);
    const { message } = await send(sue, chat.id, {
      ciphertext: bytes(),
      epoch: 1,
    });
    const edit = {
      messageId: message.id,
      ciphertext: bytes(),
      epoch: 1,
    };
    expect((await ask(sue.socket, 'message.edit', edit)).ok).toBe(true);
    // The answer got lost, the keys changed, and the phone asks again.
    await commit(sue, chat.id, 1);
    expect((await ask(sue.socket, 'message.edit', edit)).ok).toBe(true);
    const edits = (await synced(tom)).filter(
      (u) => u.type === 'message.edited',
    );
    expect(edits.map((u) => u.data.message.ciphertext)).toEqual([
      edit.ciphertext,
    ]);
  });

  it('keeps a chat a request for someone who blocked its maker, even with requests off', async () => {
    const [una, vic] = [await person('mls.una'), await person('mls.vic')];
    await ask(vic.socket, 'settings.update', { messageRequests: false });
    const chatId = (await create(una, vic)).chat.id;
    await ask(vic.socket, 'user.block', { userId: una.id });
    await send(una, chatId, { ciphertext: bytes(), epoch: 1 });
    const [member] = await t.app
      .get(DataSource)
      .query(
        `SELECT status FROM chat_member WHERE "chatId" = $1 AND "userId" = $2`,
        [chatId, vic.id],
      );
    expect(member.status).toBe('request');
  });

  it('makes nobody a contact before the first message, even with requests off', async () => {
    const [uma, viv] = [await person('mls.uma'), await person('mls.viv')];
    await ask(viv.socket, 'settings.update', { messageRequests: false });
    const { chat } = await create(uma, viv);
    expect(chat.me.awaitingAcceptance).toBe(true);
    const status = async () =>
      (await ask(viv.socket, 'chat.get', { chatId: chat.id })).chat.me.status;
    expect(await status()).toBe('request');
    await send(uma, chat.id, { ciphertext: bytes(), epoch: 1 });
    expect(await status()).toBe('active');
    expect(await chatIds(viv, 'main')).toEqual([chat.id]);
  });

  it('accepts one commit per epoch, and tells everyone in order', async () => {
    const [fay, gus] = [await person('mls.fay'), await person('mls.gus')];
    const { chat } = await create(fay, gus);
    await send(fay, chat.id, { ciphertext: bytes(), epoch: 1 });

    const requestId = randomUUID();
    const answers = await Promise.all([
      commit(fay, chat.id, 1, { requestId }),
      commit(gus, chat.id, 1),
    ]);
    expect(answers.map((a) => a.accepted).sort()).toEqual([false, true]);
    expect(answers.map((a) => a.epoch)).toEqual([2, 2]);
    // Asking again gives the same answer, also after the group moved on.
    const groupInfo = bytes();
    await commit(gus, chat.id, 2, { groupInfo });
    expect((await commit(fay, chat.id, 1, { requestId })).accepted).toBe(
      answers[0].accepted,
    );

    expect(
      await send(fay, chat.id, { ciphertext: bytes(), epoch: 1 }),
    ).toMatchObject({ ok: false, code: 'epoch' });
    expect(
      (await send(fay, chat.id, { ciphertext: bytes(), epoch: 3 })).ok,
    ).toBe(true);
    for (const who of [fay, gus]) {
      const order = (await synced(who)).flatMap((u) =>
        u.type === 'mls.commit'
          ? [`commit ${u.data.epoch}`]
          : u.type === 'message.new'
            ? ['message']
            : [],
      );
      expect(order).toEqual(['message', 'commit 1', 'commit 2', 'message']);
    }
    // What a device that fell behind needs to join again.
    expect(await ask(gus.socket, 'mls.group', { chatId: chat.id })).toEqual({
      ok: true,
      groupId: chat.mls.groupId,
      epoch: 3,
      groupInfo,
    });
  });

  it('keeps strangers, unregistered devices and made-up devices out', async () => {
    const [hal, ida, jon] = [
      await person('mls.hal'),
      await person('mls.ida'),
      await person('mls.jon'),
    ];
    for (const deviceIds of [[], [jon.deviceId], [ida.deviceId, 999999]]) {
      expect(await create(hal, ida, { deviceIds })).toMatchObject({
        ok: false,
      });
    }
    // Nothing was left behind by the refusals.
    expect(
      (await ask(hal.socket, 'direct.open', { userId: ida.id })).chat,
    ).toBeNull();

    const { chat } = await create(hal, ida);
    expect((await commit(jon, chat.id, 1)).ok).toBe(false);
    expect((await ask(jon.socket, 'mls.group', { chatId: chat.id })).ok).toBe(
      false,
    );
    expect((await commit(hal, chat.id, 1, { commit: 'not base64' })).ok).toBe(
      false,
    );

    const noDevice = await register(t.base, 'mls.kim');
    const kim = await connect(t.base, noDevice);
    open.push(kim.socket);
    expect((await ask(kim.socket, 'mls.welcomes')).ok).toBe(false);
  });

  it('looks the same to someone who was blocked as a person without keys', async () => {
    const [lee, mia] = [await person('mls.lee'), await person('mls.mia')];
    await ask(mia.socket, 'user.block', { userId: lee.id });
    expect((await create(mia, lee)).error).toContain('You blocked this person');
    expect((await create(lee, mia)).ok).toBe(false);
    expect(
      (
        await ask(lee.socket, 'message.send', {
          toUserId: mia.id,
          text: 'hello',
          clientMessageId: randomUUID(),
        })
      ).ok,
    ).toBe(true);
  });

  it('encrypts Notes to self', async () => {
    const ned = await person('mls.ned');
    const made = await create(ned, ned, { deviceIds: [], welcome: undefined });
    expect(made).toMatchObject({
      created: true,
      chat: { kind: 'self', mls: { epoch: 1 } },
    });
    expect(
      (await send(ned, made.chat.id, { ciphertext: bytes(), epoch: 1 })).ok,
    ).toBe(true);
  });

  it('drops the keys of a deleted account, and of chats that go with it', async () => {
    const [zed, yan] = [await person('mls.zed'), await person('mls.yan')];
    const notes = await create(zed, zed, {
      deviceIds: [],
      welcome: undefined,
    });
    const { chat } = await create(zed, yan);
    await send(zed, chat.id, { ciphertext: bytes(), epoch: 1 });
    const deleted = await api(t.base, zed.cookie, '/account/delete', {
      method: 'POST',
      body: JSON.stringify({ password: 'Secret#123' }),
    });
    expect(deleted.status).toBe(200);
    const left = (table: string, column: string, ids: number[]) =>
      t.app
        .get(DataSource)
        .query(`SELECT 1 FROM ${table} WHERE "${column}" = ANY($1)`, [ids]);
    // Yan never accepted, so that chat goes too.
    const chats = [notes.chat.id, chat.id];
    expect(await left('mls_group', 'chatId', chats)).toEqual([]);
    expect(await left('mls_welcome', 'chatId', chats)).toEqual([]);
    expect(await left('device', 'id', [zed.deviceId])).toEqual([]);
  });

  it('tells a phone to decrypt the preview itself, over a connection nobody notices', async () => {
    const [ola, pip] = [await person('mls.ola'), await person('mls.pip')];
    const { chat } = await create(ola, pip);
    await send(ola, chat.id, { ciphertext: bytes(), epoch: 1 });
    await ask(pip.socket, 'chat.state', { chatIds: [chat.id], accept: true });
    await api(t.base, pip.cookie, '/notifications/device', {
      method: 'PUT',
      body: JSON.stringify({ token: 'fcm-token-mls-pip-0123456789' }),
    });
    pip.socket.disconnect();
    const pushed = async (ciphertext: string) => {
      phone.sent = [];
      await send(ola, chat.id, { ciphertext, epoch: 1 });
      await vi.waitFor(() => expect(phone.sent).toHaveLength(1));
      return phone.sent[0];
    };
    const push = await pushed(bytes());
    expect(push).toMatchObject({ title: 'mls.ola', encrypted: 'true' });
    expect(push.body).toBeUndefined();
    expect(push.ciphertext).toBeUndefined();

    // Past the grace period of the connection that closed: last seen is saved, then announced.
    await vi.waitFor(
      () =>
        expect(ola.events).toContainEqual({
          name: 'presence',
          data: expect.objectContaining({ userId: pip.id, online: false }),
        }),
      { timeout: 5000 },
    );
    const before = await ask(ola.socket, 'presence.get', { userId: pip.id });
    expect(before.lastSeenAt).toBeTruthy();
    const heard = ola.events.length;
    const quiet = await connect(t.base, pip, { mode: 'quiet' });
    open.push(quiet.socket);
    const got = (await ask(quiet.socket, 'sync', { sinceSeq: 0 })).updates;
    expect(got.at(-1).data.message.id).toBe(Number(push.messageId));
    // Still pushed to, as nothing comes in live here.
    const next = bytes();
    await pushed(next);
    expect(quiet.updates()).toEqual([]);
    // It can only fetch: no watching people, opening chats, sending or calling.
    for (const [event, request] of [
      ['presence.get', { userId: ola.id }],
      ['presence.watch', { userIds: [ola.id] }],
      ['chat.open', { chatId: chat.id }],
      ['message.send', { chatId: chat.id, text: 'hi' }],
      ['call.start', { userId: ola.id }],
    ] as const) {
      expect(await ask(quiet.socket, event, request)).toEqual({
        ok: false,
        error: 'Not on a quiet connection.',
        code: 'failed',
      });
    }
    quiet.socket.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await ask(ola.socket, 'presence.get', { userId: pip.id })).toEqual(
      before,
    );
    expect(
      ola.events.slice(heard).filter((e) => e.name === 'presence'),
    ).toEqual([]);
  });

  it('encrypts a group, and takes messages only for the people who are in it now', async () => {
    const [ida, jo, kim, lee] = [
      await person('mls.gida'),
      await person('mls.gjo'),
      await person('mls.gkim'),
      await person('mls.glee'),
    ];
    const plain = await register(t.base, 'mls.nokeys');
    const app = await connect(t.base, plain);
    open.push(app.socket);
    for (const { socket } of [jo, kim, lee, app]) {
      await ask(socket, 'settings.update', { groupAddPolicy: 'everyone' });
    }
    const group = {
      title: 'Crew',
      groupId: randomUUID(),
      groupInfo: bytes(),
      welcome: bytes(),
      memberIds: [jo.id, kim.id],
      deviceIds: [jo.deviceId], // Kim's phone was out of key packages
    };
    const make = (extra: object = {}) =>
      ask(ida.socket, 'mls.createGroup', { ...group, ...extra });
    expect((await make({ memberIds: [jo.id, plain.id] })).ok).toBe(false);
    expect((await make({ deviceIds: [lee.deviceId] })).ok).toBe(false);
    const made = await make();
    expect(made.chat).toMatchObject({
      kind: 'group',
      mls: { groupId: group.groupId, epoch: 1 },
    });
    const chatId = made.chat.id;
    expect((await make()).chat.id).toBe(chatId);
    expect((await synced(jo)).map((u) => u.type)).toEqual([
      'mls.welcome',
      'chat.new',
    ]);
    expect((await synced(kim)).map((u) => u.type)).toEqual(['chat.new']);
    // The same people can't get a plain group, but someone without keys still can.
    const old = (memberIds: number[]) =>
      ask(ida.socket, 'group.create', { title: 'Crew', memberIds });
    expect(await old([jo.id, kim.id])).toMatchObject({ code: 'encrypt' });
    expect((await old([jo.id, plain.id])).chat.mls).toBeNull();

    const now = async (who: Person) =>
      ask<{ ok: boolean; version: number; devices: object[] }>(
        who.socket,
        'mls.members',
        {
          chatId,
        },
      );
    const first = await now(ida);
    expect(first.devices).toHaveLength(3);
    const say = (from: Person, epoch: number, members: number) =>
      send(from, chatId, { ciphertext: bytes(), epoch, members });
    expect((await say(ida, 1, first.version)).ok).toBe(true);
    expect(
      await send(ida, chatId, { ciphertext: bytes(), epoch: 1 }),
    ).toMatchObject({ code: 'members' });

    // Someone new: whoever writes next lets their device in.
    const add = (id: number) =>
      ask(ida.socket, 'group.add', { chatId, userIds: [id] });
    expect((await add(plain.id)).ok).toBe(false);
    expect((await add(lee.id)).ok).toBe(true);
    expect(await say(jo, 1, first.version)).toMatchObject({ code: 'members' });
    const welcome = bytes();
    expect(
      (await commit(jo, chatId, 1, { deviceIds: [lee.deviceId], welcome }))
        .accepted,
    ).toBe(true);
    expect((await ask(lee.socket, 'mls.welcomes')).welcomes).toEqual([
      { chatId, welcome },
    ]);
    const heard = (await synced(lee)).map((u) => u.type);
    expect(heard.indexOf('mls.welcome')).toBeLessThan(
      heard.indexOf('mls.commit'),
    );
    const second = await now(jo);
    expect((await say(jo, 2, second.version)).ok).toBe(true);

    // Someone gone: no welcome is left for them, and nothing made with them in mind is taken.
    await ask(ida.socket, 'group.remove', { chatId, userId: lee.id });
    expect((await ask(lee.socket, 'mls.welcomes')).welcomes).toEqual([]);
    expect((await now(lee)).ok).toBe(false);
    expect((await commit(lee, chatId, 2)).ok).toBe(false);
    expect(await say(jo, 2, second.version)).toMatchObject({ code: 'members' });
    const third = await now(jo);
    expect(third.devices).toHaveLength(3);
    expect(third.version).toBeGreaterThan(second.version);

    // By invite link the same goes: with keys only, and the next message is for them too.
    const rest = async (who: Account, path: string, body = {}) => {
      const response = await api(t.base, who.cookie, path, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    for (const needsApproval of [false, true]) {
      const { code } = (
        await rest(ida, `/chats/${chatId}/invites`, { needsApproval })
      ).body;
      expect(await rest(plain, `/invites/${code}/join`)).toMatchObject({
        status: 400,
        body: { code: 'keys' },
      });
    }
    const { code } = (await rest(ida, `/chats/${chatId}/invites`)).body;
    const max = await person('mls.gmax');
    expect((await rest(max, `/invites/${code}/join`)).body.state).toBe(
      'member',
    );
    expect(await say(jo, 2, third.version)).toMatchObject({ code: 'members' });
    const fourth = await now(jo);
    expect(fourth.devices).toHaveLength(4);
    expect((await say(jo, 2, fourth.version)).ok).toBe(true);

    // Whoever signs a device out, no message is made for it any more.
    await rest(max, '/auth/logout');
    expect(await say(jo, 2, fourth.version)).toMatchObject({ code: 'members' });
    const fifth = await now(jo);
    expect(fifth.devices).toHaveLength(3);

    // The same when someone deletes their account.
    expect(
      (await ask(ida.socket, 'group.add', { chatId, userIds: [lee.id] })).ok,
    ).toBe(true);
    const sixth = await now(jo);
    expect(sixth.devices).toHaveLength(4);
    await rest(lee, '/account/delete', { password: 'Secret#123' });
    expect(await say(jo, 2, sixth.version)).toMatchObject({ code: 'members' });
    expect((await now(jo)).devices).toHaveLength(3);

    // The largest commit there can be gets through.
    const huge = () => bytes(256 * 1024);
    const large = await ask(jo.socket, 'mls.commit', {
      chatId,
      epoch: 2,
      requestId: randomUUID(),
      commit: huge(),
      groupInfo: huge(),
      welcome: huge(),
      deviceIds: [kim.deviceId],
    });
    expect(large).toMatchObject({ ok: true, accepted: true });
  });

  it('creates nothing encrypted while the switch is off', async () => {
    const [quin, ray] = [await person('mls.quin'), await person('mls.ray')];
    process.env.ENCRYPTED_CHATS = 'false';
    try {
      expect((await create(quin, ray)).ok).toBe(false);
      const sent = await ask(quin.socket, 'message.send', {
        toUserId: ray.id,
        text: 'hello',
        clientMessageId: randomUUID(),
      });
      expect(sent.message).toMatchObject({ text: 'hello', ciphertext: null });
    } finally {
      process.env.ENCRYPTED_CHATS = 'true';
    }
  });
});
