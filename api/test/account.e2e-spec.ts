import { randomBytes, randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accept,
  Account,
  api,
  ask,
  connect,
  once,
  openToGroups,
  pause,
  register,
  signIn,
  startApp,
  TestApp,
} from './helpers';

const PASSWORD = 'Secret#123';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('Your account: export and deletion', () => {
  let t: TestApp;
  let db: DataSource;

  beforeAll(async () => {
    t = await startApp();
    db = t.app.get(DataSource);
  });
  afterAll(() => t.close());

  const send = async (
    from: Account,
    to: { toUserId?: number; chatId?: number },
    text: string,
  ) => {
    const { socket } = await connect(t.base, from);
    const result = await ask(socket, 'message.send', {
      ...to,
      text,
      clientMessageId: randomUUID(),
    });
    socket.close();
    return result;
  };
  const request = async (who: Account, event: string, data: object = {}) => {
    const { socket } = await connect(t.base, who);
    const result = await ask(socket, event, data);
    socket.close();
    return result;
  };
  /** Two people with an accepted chat. */
  const befriend = async (a: Account, b: Account, text = 'hello') => {
    const { chatId } = (await send(a, { toUserId: b.id }, text)).message;
    const { socket } = await connect(t.base, b);
    await accept(socket, chatId);
    socket.close();
    return chatId as number;
  };
  const remove = (who: Account, body: object = { password: PASSWORD }) =>
    api(t.base, who.cookie, '/account/delete', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  const exported = async (who: Account) => {
    const response = await api(t.base, who.cookie, '/account/export');
    expect(response.status).toBe(200);
    return { response, data: JSON.parse(await response.text()) };
  };
  const uploadPhoto = async (who: Account) => {
    const form = new FormData();
    form.append('avatar', new Blob([PNG]), 'me.png');
    const response = await fetch(`${t.base}/api/users/me/avatar`, {
      method: 'POST',
      headers: { cookie: who.cookie },
      body: form,
    });
    return ((await response.json()) as { avatarUrl: string }).avatarUrl;
  };

  describe('export', () => {
    it('needs a session', async () => {
      expect((await fetch(`${t.base}/api/account/export`)).status).toBe(401);
    });

    it('holds your profile, sign-in, devices, settings, blocks and chats, and no secrets', async () => {
      const ana = await register(t.base, 'x_ana');
      const ben = await register(t.base, 'x_ben');
      const cat = await register(t.base, 'x_cat');
      await uploadPhoto(ana);
      const chatId = await befriend(ana, ben, 'first "quoted" line\nsecond');
      await send(ben, { chatId }, 'and back');
      await send(ana, { toUserId: ana.id }, 'buy milk');
      await request(ana, 'settings.update', { theme: 'dark' });
      await request(ana, 'user.block', { userId: cat.id });

      const { response, data } = await exported(ana);
      expect(response.headers.get('content-disposition')).toMatch(
        /^attachment; filename="huginn-export-\d{4}-\d\d-\d\d\.json"$/,
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(data.profile).toMatchObject({
        id: ana.id,
        username: 'x_ana',
        email: 'xana@e2e.test',
        photo: `data:image/png;base64,${PNG.toString('base64')}`,
      });
      expect(data.signIn).toEqual({ password: true, linkedAccounts: [] });
      expect(data.devices).toHaveLength(1);
      expect(data.settings).toMatchObject({
        theme: 'dark',
        readReceipts: true,
        lastSeenVisibility: 'contacts',
        notifyPreviews: true,
      });
      expect(data.blockedPeople).toMatchObject([{ username: 'x_cat' }]);
      const direct = data.chats.find((c: any) => c.kind === 'direct');
      expect(direct.messages).toMatchObject([
        { from: { username: 'x_ana' }, text: 'first "quoted" line\nsecond' },
        { from: { username: 'x_ben' }, text: 'and back' },
      ]);
      expect(
        data.chats.find((c: any) => c.kind === 'self').messages,
      ).toMatchObject([{ text: 'buy milk' }]);

      const [{ password }] = await db.query(
        'SELECT password FROM "user" WHERE "Id" = $1',
        [ana.id],
      );
      const [{ tokenHash }] = await db.query(
        'SELECT "tokenHash" FROM session WHERE "userId" = $1',
        [ana.id],
      );
      const text = JSON.stringify(data);
      expect(text).not.toContain(password);
      expect(text).not.toContain(tokenHash);
      // Other people's emails are theirs.
      expect(text).not.toContain('xben@e2e.test');
    });

    it('has only what you may see in each chat, however long it is', async () => {
      const eve = await register(t.base, 'x_eve');
      const fin = await register(t.base, 'x_fin');
      const gus = await register(t.base, 'x_gus');
      await openToGroups(t.base, fin, gus);
      const { chat } = await request(eve, 'group.create', {
        title: 'Readers',
        memberIds: [fin.id, gus.id],
      });
      // More than one page of the export.
      await db.query(
        `INSERT INTO message ("chatId", "senderId", kind, body)
         SELECT $1, $2, 'text', 'line ' || n FROM generate_series(1, 2500) n`,
        [chat.id, eve.id],
      );
      const gone = (await send(eve, { chatId: chat.id }, 'oops')).message.id;
      await request(eve, 'message.delete', {
        messageIds: [gone],
        scope: 'all',
      });
      const mine = (await send(eve, { chatId: chat.id }, 'for the others'))
        .message.id;
      await request(gus, 'message.delete', { messageIds: [mine], scope: 'me' });
      await request(eve, 'group.remove', { chatId: chat.id, userId: gus.id });
      await send(eve, { chatId: chat.id }, 'after gus');

      const inGroup = async (who: Account) =>
        (await exported(who)).data.chats.find((c: any) => c.id === chat.id);
      const full = await inGroup(fin);
      const lines = full.messages.filter((m: any) =>
        m.text?.startsWith('line '),
      );
      expect(lines).toHaveLength(2500);
      expect(new Set(lines.map((m: any) => m.id)).size).toBe(2500);
      const tombstone = full.messages.find((m: any) => m.id === gone);
      expect(tombstone.deletedAt).toBeTruthy();
      expect(tombstone).not.toHaveProperty('text');
      expect(full.messages.at(-1).text).toBe('after gus');
      expect(full.members.map((m: any) => m.username)).toEqual([
        'x_eve',
        'x_fin',
      ]);

      const partial = await inGroup(gus);
      const texts = partial.messages.map((m: any) => m.text);
      expect(texts).not.toContain('after gus');
      expect(texts).not.toContain('for the others');
      expect(partial.members).toEqual([]);

      await request(fin, 'chat.state', { chatIds: [chat.id], clear: true });
      expect((await inGroup(fin)).messages).toEqual([]);
    });
  });

  describe('deletion', () => {
    it('refuses without the right password, and the old unconfirmed route is gone', async () => {
      const ana = await register(t.base, 'd_wrong');
      for (const body of [{}, { password: 'nope' }, { username: 'd_wrong' }]) {
        expect((await remove(ana, body)).status).toBe(403);
      }
      expect(
        (
          await api(t.base, ana.cookie, `/users/${ana.id}`, {
            method: 'DELETE',
          })
        ).status,
      ).toBe(404);
      expect((await api(t.base, ana.cookie, '/auth/session')).status).toBe(200);
      expect(
        (
          await fetch(`${t.base}/api/account/delete`, {
            method: 'POST',
          })
        ).status,
      ).toBe(401);
      // From another site, not even with the password.
      expect(
        (
          await api(t.base, ana.cookie, '/account/delete', {
            method: 'POST',
            headers: { origin: 'https://evil.example' },
            body: JSON.stringify({ password: PASSWORD }),
          })
        ).status,
      ).toBe(403);
    });

    it('limits password guesses with the sign-in limit', async () => {
      const ana = await register(t.base, 'd_guess');
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        statuses.push((await remove(ana, { password: `nope${i}` })).status);
      }
      expect(statuses.slice(0, 10)).toEqual(Array(10).fill(403));
      expect(statuses[10]).toBe(429);
      expect((await remove(ana)).status).toBe(429);
    });

    it('takes the username instead from someone without a password', async () => {
      const ana = await register(t.base, 'd_nopass');
      await db.query('UPDATE "user" SET password = NULL WHERE "Id" = $1', [
        ana.id,
      ]);
      expect((await remove(ana, { password: '' })).status).toBe(403);
      expect((await remove(ana, { username: 'someone' })).status).toBe(403);
      expect((await remove(ana, { username: 'D_NoPass' })).status).toBe(200);
    });

    it('leaves nothing about the person in any table, and signs every device out', async () => {
      const ana = await register(t.base, 'd_ana');
      const ben = await register(t.base, 'd_ben');
      const cat = await register(t.base, 'd_cat');
      await api(t.base, ana.cookie, '/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ displayName: 'Ana Secret', bio: 'My bio' }),
      });
      const photo = await uploadPhoto(ana);
      const file = join(process.cwd(), photo.replace('/api/', ''));
      expect(existsSync(file)).toBe(true);
      await befriend(ana, ben);
      const selfId = (await send(ana, { toUserId: ana.id }, 'my secret note'))
        .message.chatId;
      await request(ana, 'settings.update', { theme: 'dark' });
      await request(ana, 'user.block', { userId: cat.id });
      await request(cat, 'user.block', { userId: ana.id });
      await db.query(
        `INSERT INTO user_identity ("userId", issuer, subject, email) VALUES ($1, 'https://idp', 'ana-sub', 'ana@idp')`,
        [ana.id],
      );
      const other = await signIn(t.base, 'dana@e2e.test');
      const here = await connect(t.base, ana);
      const signedOut = once(here.socket, 'unauthorized');

      const response = await remove(ana);
      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie()[0]).toMatch(/huginn_session=;/);
      await signedOut;
      for (const cookie of [ana.cookie, other.cookie]) {
        expect((await api(t.base, cookie, '/auth/session')).status).toBe(401);
      }
      expect((await signIn(t.base, 'dana@e2e.test')).response.status).toBe(401);

      // Any "going offline" of their last socket must not write last seen back.
      const [row] = await db.query('SELECT * FROM "user" WHERE "Id" = $1', [
        ana.id,
      ]);
      expect(row).toMatchObject({
        username: `deleted-${ana.id}`,
        usernameKey: null,
        displayName: null,
        bio: null,
        avatarUrl: null,
        email: null,
        password: null,
        lastSeenAt: null,
      });
      expect(existsSync(file)).toBe(false);
      const count = async (table: string, where: string, value = ana.id) =>
        Number(
          (
            await db.query(
              `SELECT count(*) AS n FROM ${table} WHERE ${where} = $1`,
              [value],
            )
          )[0].n,
        );
      for (const table of [
        'session',
        'user_identity',
        'user_update',
        'message_hidden',
        'watermark_log',
        'push_subscription',
        'device_token',
      ]) {
        expect([table, await count(table, '"userId"')]).toEqual([table, 0]);
      }
      expect(await count('block', '"blockerId"')).toBe(0);
      expect(await count('block', '"blockedId"')).toBe(0);
      expect(await count('chat', 'id', selfId)).toBe(0);
      expect(await count('message', '"chatId"', selfId)).toBe(0);
      const [settings] = await db.query(
        'SELECT theme, "lastSeenVisibility" FROM user_settings WHERE "userId" = $1',
        [ana.id],
      );
      expect(settings).toEqual({
        theme: 'system',
        lastSeenVisibility: 'nobody',
      });

      // The name and the email can be used again, by a new account that shares nothing.
      const again = await register(t.base, 'd_ana');
      expect(again.id).not.toBe(ana.id);
      expect((await request(again, 'chats.list')).chats).toEqual([]);
    });

    it("keeps your messages for the other person, live and later, as a chat they can't write in", async () => {
      const ana = await register(t.base, 'k_ana');
      const ben = await register(t.base, 'k_ben');
      const chatId = await befriend(ana, ben, 'remember this');
      const open = await connect(t.base, ben);
      const before = open.hello.seq;
      const renamed = once(open.socket, 'userUpdated');
      expect((await remove(ana)).status).toBe(200);

      expect(await renamed).toMatchObject({
        Id: ana.id,
        displayName: 'Deleted account',
        deleted: true,
      });
      const check = (chat: any) =>
        expect(chat.members.find((m: any) => m.Id === ana.id)).toMatchObject({
          displayName: 'Deleted account',
          avatarUrl: null,
          deleted: true,
        });
      // A device that was away hears it too.
      const { updates } = await ask(open.socket, 'sync', { sinceSeq: before });
      const update = updates.find((u: any) => u.type === 'chat.new');
      expect(update.data.chat.id).toBe(chatId);
      check(update.data.chat);
      check((await ask(open.socket, 'chat.get', { chatId })).chat);
      const page = await ask(open.socket, 'messages.page', { chatId });
      expect(page.messages[0]).toMatchObject({
        text: 'remember this',
        sender: { displayName: 'Deleted account', deleted: true },
      });

      for (const to of [{ chatId }, { toUserId: ana.id }]) {
        expect(
          await ask(open.socket, 'message.send', {
            ...to,
            text: 'still there?',
            clientMessageId: randomUUID(),
          }),
        ).toEqual({ ok: false, error: 'This person deleted their account.' });
      }
      expect(
        (await ask(open.socket, 'call.start', { userId: ana.id })).ok,
      ).toBe(false);
      expect(
        (await ask(open.socket, 'presence.get', { userId: ana.id })).online,
      ).toBeUndefined();
      open.socket.close();
      expect(JSON.stringify((await exported(ben)).data)).not.toContain('k_ana');

      // Once the other person goes too, nobody is left to keep the chat for.
      expect((await remove(ben)).status).toBe(200);
      expect(
        await db.query('SELECT id FROM chat WHERE id = $1', [chatId]),
      ).toEqual([]);
    });

    it("can't be found, started a chat with or added to a group any more", async () => {
      const ana = await register(t.base, 'f_ana');
      const ben = await register(t.base, 'f_ben');
      const cat = await register(t.base, 'f_cat');
      const dan = await register(t.base, 'f_dan');
      await openToGroups(t.base, ana, cat, dan);
      await befriend(ana, ben);
      expect((await remove(ana)).status).toBe(200);

      for (const q of ['f_ana', 'deleted', 'Deleted account']) {
        const found = await (
          await api(t.base, ben.cookie, `/search?q=${encodeURIComponent(q)}`)
        ).json();
        const people = await (
          await api(
            t.base,
            ben.cookie,
            `/users/search?q=${encodeURIComponent(q)}`,
          )
        ).json();
        const ids = JSON.stringify([found, people]);
        expect(ids).not.toContain(`"Id":${ana.id},`);
      }
      expect(
        await request(cat, 'direct.open', { userId: ana.id }),
      ).toMatchObject({ ok: false });
      expect((await send(cat, { toUserId: ana.id }, 'hi')).ok).toBe(false);
      expect(
        await request(ben, 'group.create', {
          title: 'Trio',
          memberIds: [ana.id, dan.id],
        }),
      ).toMatchObject({ ok: false });
      const { chat } = await request(ben, 'group.create', {
        title: 'Trio',
        memberIds: [cat.id, dan.id],
      });
      expect(
        await request(ben, 'group.add', { chatId: chat.id, userIds: [ana.id] }),
      ).toMatchObject({ ok: false });
    });

    it('hands groups on, leaves them, and takes the name out of their history', async () => {
      const ana = await register(t.base, 'o_ana');
      const ben = await register(t.base, 'o_ben');
      const cat = await register(t.base, 'o_cat');
      await openToGroups(t.base, ana, ben, cat);
      const { chat } = await request(ana, 'group.create', {
        title: 'Handover',
        memberIds: [ben.id, cat.id],
      });
      await request(ana, 'group.role', {
        chatId: chat.id,
        userId: cat.id,
        role: 'admin',
      });
      await send(ana, { chatId: chat.id }, 'keep going');
      const watching = await connect(t.base, ben);
      expect((await remove(ana)).status).toBe(200);
      await pause(100);

      const live = watching.updates().map((u: any) => u.type);
      expect(live).toContain('message.new');
      const now = (await ask(watching.socket, 'chat.get', { chatId: chat.id }))
        .chat;
      expect(now.members.map((m: any) => [m.username, m.role]).sort()).toEqual([
        ['o_ben', 'member'],
        ['o_cat', 'owner'],
      ]);
      const { messages } = await ask(watching.socket, 'messages.page', {
        chatId: chat.id,
      });
      watching.socket.close();
      expect(messages[0].system).toMatchObject({
        type: 'group.left',
        names: { [ana.id]: 'Deleted account' },
      });
      expect(
        messages.find((m: any) => m.text === 'keep going').sender.deleted,
      ).toBe(true);
      expect(JSON.stringify(messages)).not.toContain('o_ana');
      // The other names in those lines are left alone.
      expect(JSON.stringify(messages)).toContain('o_cat');
    });

    it('waits for a group made at the same moment, and then refuses instead of leaving it ownerless', async () => {
      const ana = await register(t.base, 'w_ana');
      const ben = await register(t.base, 'w_ben');
      const other = db.createQueryRunner();
      let answer: Promise<Response>;
      let chatId: number;
      try {
        await other.startTransaction();
        [{ id: chatId }] = await other.query(
          `INSERT INTO chat (kind, title) VALUES ('group', 'Just now') RETURNING id`,
        );
        await other.query(
          `INSERT INTO chat_member ("chatId", "userId", role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`,
          [chatId, ana.id, ben.id],
        );
        answer = remove(ana);
        await pause(1000);
        await other.commitTransaction();
      } finally {
        await other.release();
      }
      expect((await answer).status).toBe(409);
      expect((await api(t.base, ana.cookie, '/users/me')).status).toBe(200);
      expect((await remove(ana)).status).toBe(200);
      const { chat } = await request(ben, 'chat.get', { chatId });
      expect(chat.members.map((m: any) => [m.username, m.role])).toEqual([
        ['w_ben', 'owner'],
      ]);
    });

    it("doesn't put someone in a group while their account is being deleted", async () => {
      const ana = await register(t.base, 'v_ana');
      const ben = await register(t.base, 'v_ben');
      const cat = await register(t.base, 'v_cat');
      await openToGroups(t.base, ana, cat);
      const { socket } = await connect(t.base, ben);
      const deleting = db.createQueryRunner();
      let answer: Promise<any>;
      try {
        await deleting.startTransaction();
        await deleting.query(
          'SELECT 1 FROM "user" WHERE "Id" = $1 FOR UPDATE',
          [ana.id],
        );
        answer = ask(socket, 'group.create', {
          title: 'Too late',
          memberIds: [ana.id, cat.id],
        });
        await pause(300);
        await deleting.query(
          'UPDATE "user" SET "deletedAt" = now() WHERE "Id" = $1',
          [ana.id],
        );
        await deleting.commitTransaction();
      } finally {
        await deleting.release();
      }
      expect(await answer).toMatchObject({
        ok: false,
        error: "Some of those people couldn't be found.",
      });
      socket.close();
    });

    it('removes a group only they were left in, and a request nobody accepted', async () => {
      const ana = await register(t.base, 'r_ana');
      const ben = await register(t.base, 'r_ben');
      const cat = await register(t.base, 'r_cat');
      const waiting = (await send(ana, { toUserId: ben.id }, 'hi stranger'))
        .message.chatId;
      const asked = (await send(cat, { toUserId: ana.id }, 'hi ana')).message
        .chatId;
      const open = await connect(t.base, ben);
      expect((await request(ben, 'chats.folders')).requests.count).toBe(1);
      expect((await remove(ana)).status).toBe(200);
      await pause(100);
      expect(open.updates()).toContainEqual(
        expect.objectContaining({
          type: 'chat.removed',
          data: { chatId: waiting },
        }),
      );
      open.socket.close();
      expect((await request(ben, 'chats.folders')).requests.count).toBe(0);
      // The one who asked them keeps their own message, and stops waiting for an answer.
      const kept = (await request(cat, 'chat.get', { chatId: asked })).chat;
      expect(kept.me.awaitingAcceptance).toBe(false);
      expect(kept.lastMessage.text).toBe('hi ana');
    });

    it('destroys the keys of encrypted chats, which the export only marks', async () => {
      process.env.ENCRYPTED_CHATS = 'true';
      try {
        const bytes = () => randomBytes(40).toString('base64');
        const person = async (name: string) => {
          const account = await register(t.base, name);
          const call = async (method: string, path: string, body: object) =>
            (
              await api(t.base, account.cookie, `/encryption/${path}`, {
                method,
                body: JSON.stringify(body),
              })
            ).json();
          const device: any = await call('PUT', 'device', {
            secret: randomBytes(32).toString('base64url'),
          });
          await call('POST', 'key-packages', { packages: [bytes(), bytes()] });
          return { ...account, deviceId: device.id as number };
        };
        const ana = await person('e_ana');
        const ben = await person('e_ben');
        const start = (from: Account, to: typeof ana) =>
          request(from, 'mls.create', {
            toUserId: to.id,
            groupId: randomUUID(),
            deviceIds: [to.deviceId],
            welcome: bytes(),
            groupInfo: bytes(),
          });
        const chatId = (await start(ana, ben)).chat.id;
        const message = { ciphertext: bytes(), epoch: 1 };
        const sent = await request(ana, 'message.send', {
          chatId,
          clientMessageId: randomUUID(),
          ...message,
        });
        expect(sent.ok).toBe(true);
        await request(ben, 'chat.state', { chatIds: [chatId], accept: true });
        // A welcome still waiting for the person who goes.
        const cat = await person('e_cat');
        expect((await start(cat, ana)).ok).toBe(true);

        const { data } = await exported(ana);
        expect(data.devices).toMatchObject([{ hasEncryptionKeys: true }]);
        const [line] = data.chats.find((c: any) => c.id === chatId).messages;
        expect(line.encrypted).toBe(true);
        expect(line).not.toHaveProperty('text');

        expect((await remove(ana)).status).toBe(200);
        for (const [table, column] of [
          ['device', 'id'],
          ['key_package', '"deviceId"'],
          ['mls_welcome', '"deviceId"'],
        ]) {
          expect(
            await db.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [
              ana.deviceId,
            ]),
          ).toEqual([]);
        }
        // The other side keeps the message, and can't start over with nobody there.
        const kept = (await request(ben, 'chat.get', { chatId })).chat;
        expect(kept.lastMessage.ciphertext).toBe(message.ciphertext);
        expect((await start(await person('e_dan'), ana)).ok).toBe(false);
      } finally {
        delete process.env.ENCRYPTED_CHATS;
      }
    });

    it('takes them out of the reports, which stay for the moderators', async () => {
      const ana = await register(t.base, 'rep_ana');
      const ben = await register(t.base, 'rep_ben');
      const mod = await register(t.base, 'rep_mod');
      await db.query('INSERT INTO moderator VALUES ($1), ($2)', [
        ana.id,
        mod.id,
      ]);
      await openToGroups(t.base, ana, mod);
      await befriend(ana, ben);
      const { chat } = await request(ben, 'group.create', {
        title: 'Reported',
        memberIds: [ana.id, mod.id],
      });
      const { message } = await send(ana, { chatId: chat.id }, 'rude words');
      const report = (who: Account, body: object) =>
        api(t.base, who.cookie, '/reports', {
          method: 'POST',
          body: JSON.stringify({ reason: 'other', ...body }),
        });
      const messages = [{ id: message.id }];
      expect((await report(ben, { personId: ana.id, messages })).status).toBe(
        204,
      );
      expect((await report(ben, { groupId: chat.id, messages })).status).toBe(
        204,
      );
      expect(
        (await report(ana, { personId: ben.id, note: 'Started it' })).status,
      ).toBe(204);
      const { data } = await exported(ana);
      expect(data.profile.moderator).toBe(true);
      expect(data.reports).toMatchObject([
        {
          about: { username: 'rep_ben' },
          reason: 'other',
          details: 'Started it',
        },
      ]);
      // What she was reported for isn't hers to know.
      expect(JSON.stringify(data.reports)).not.toContain('rude words');
      expect((await exported(ben)).data.reports).toMatchObject([
        { about: { username: 'rep_ana' }, messages: [{ text: 'rude words' }] },
        { about: null, group: 'Reported' },
      ]);

      expect((await remove(ana)).status).toBe(200);
      const { reports } = await (
        await api(t.base, mod.cookie, '/reports')
      ).json();
      expect(reports).toMatchObject([
        { person: { username: 'rep_ben' }, reporter: null, note: 'Started it' },
        {
          group: { title: 'Reported' },
          reporter: { username: 'rep_ben' },
          messages: [
            { text: 'rude words', sender: { id: null, username: null } },
          ],
        },
      ]);
      expect(
        await db.query('SELECT * FROM moderator WHERE "userId" = $1', [ana.id]),
      ).toEqual([]);
      expect((await report(ben, { personId: ana.id })).status).toBe(404);
    });

    it('takes reactions back live, and forgets invite links made and joins asked for', async () => {
      const ana = await register(t.base, 'z_ana');
      const ben = await register(t.base, 'z_ben');
      const cat = await register(t.base, 'z_cat');
      const eli = await register(t.base, 'z_eli');
      const direct = await befriend(ana, ben);
      const theirs = (await send(ben, { chatId: direct }, 'nice one')).message;
      await request(ana, 'message.react', {
        messageId: theirs.id,
        emoji: '👍',
      });
      await request(ben, 'message.react', {
        messageId: theirs.id,
        emoji: '🎉',
      });

      const invite = async (who: Account, chatId: number) =>
        (
          await api(t.base, who.cookie, `/chats/${chatId}/invites`, {
            method: 'POST',
            body: JSON.stringify({ needsApproval: true }),
          })
        ).json() as Promise<{ code: string }>;
      const enter = (who: Account, code: string) =>
        api(t.base, who.cookie, `/invites/${code}/join`, { method: 'POST' });
      await openToGroups(t.base, cat, eli);
      const group = async (owner: Account, title: string) =>
        (
          await request(owner, 'group.create', {
            title,
            memberIds: [cat.id, eli.id],
          })
        ).chat.id as number;
      // Ana made a link to her own group, and waits to be let into Ben's.
      const hers = await group(ana, 'Hers');
      const link = await invite(ana, hers);
      const his = await group(ben, 'His');
      expect((await enter(ana, (await invite(ben, his)).code)).status).toBe(
        200,
      );

      const { data } = await exported(ana);
      expect(data.joinRequests).toMatchObject([
        { group: 'His', declinedAt: null },
      ]);
      expect(data.inviteLinks).toMatchObject([
        { chatId: hers, needsApproval: true },
      ]);
      expect(JSON.stringify(data)).not.toContain(link.code);
      const messages = data.chats.find((c: any) => c.id === direct).messages;
      expect(messages.at(-1)).toMatchObject({
        text: 'nice one',
        yourReaction: '👍',
      });

      const live = await connect(t.base, ben);
      expect((await remove(ana)).status).toBe(200);
      await pause(300);
      const changes = live
        .updates()
        .filter((u: any) => u.type === 'message.reactions');
      expect(changes.map((u: any) => u.data)).toEqual([
        {
          chatId: direct,
          messageId: theirs.id,
          reactions: [{ emoji: '🎉', userIds: [ben.id] }],
        },
      ]);
      const about = live
        .updates()
        .filter((u: any) => u.data.chat?.id === his)
        .at(-1);
      expect(about?.data.chat.joinRequests).toBe(0);
      live.socket.close();

      const waiting = await api(t.base, ben.cookie, `/chats/${his}/invites`);
      expect((await waiting.json()).requests).toEqual([]);
      for (const [table, column] of [
        ['message_reaction', 'userId'],
        ['group_join_request', 'userId'],
        ['group_invite', 'createdById'],
      ]) {
        const [{ n }] = await db.query(
          `SELECT count(*)::int AS n FROM ${table} WHERE "${column}" = $1`,
          [ana.id],
        );
        expect([table, n]).toEqual([table, 0]);
      }
      // The group keeps its link.
      const dan = await register(t.base, 'z_dan');
      expect((await enter(dan, link.code)).status).toBe(200);
    });

    it('leaves a chat the other person removed from their list off it', async () => {
      const ana = await register(t.base, 'h_ana');
      const ben = await register(t.base, 'h_ben');
      const chatId = await befriend(ana, ben);
      expect(
        (await request(ben, 'chat.state', { chatIds: [chatId], delete: true }))
          .ok,
      ).toBe(true);
      const open = await connect(t.base, ben);
      expect((await remove(ana)).status).toBe(200);
      const { updates } = await ask(open.socket, 'sync', {
        sinceSeq: open.hello.seq,
      });
      open.socket.close();
      expect(updates.map((u: any) => u.type)).not.toContain('chat.new');
    });

    it('hangs up first when they are in a call', async () => {
      const ana = await register(t.base, 'c_ana');
      const ben = await register(t.base, 'c_ben');
      await befriend(ana, ben);
      const a = await connect(t.base, ana);
      const b = await connect(t.base, ben);
      const { call } = await ask(a.socket, 'call.start', { userId: ben.id });
      await ask(b.socket, 'call.accept', { callId: call.id });
      expect((await remove(ana)).status).toBe(200);
      const now = await ask(b.socket, 'call.get', { callId: call.id });
      expect(now.call.state).toBe('ended');
      expect((await ask(b.socket, 'calls.list')).calls[0].person).toMatchObject(
        { displayName: 'Deleted account', deleted: true },
      );
      a.socket.close();
      b.socket.close();
    });
  });
});
