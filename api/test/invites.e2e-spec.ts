import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataSource } from 'typeorm';
import {
  Account,
  api,
  connect,
  openToGroups,
  register,
  startApp,
  TestApp,
} from './helpers';

describe('Group invite links (4.9)', () => {
  let app: TestApp;
  let owner: Account;
  let admin: Account;
  let member: Account;
  const sockets: Record<string, Awaited<ReturnType<typeof connect>>> = {};
  let chatId: number;
  let strangers = 0;

  const ask = (who: string, event: string, data: object) =>
    sockets[who].socket.timeout(5000).emitWithAck(event, data);
  const view = async (who: string) =>
    (await ask(who, 'chat.get', { chatId })).chat;
  const call = async (
    who: Account,
    method: string,
    path: string,
    body?: object,
  ): Promise<{ status: number; body: any }> => {
    const response = await api(app.base, who.cookie, path, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const create = async (options: object = {}, who = owner) =>
    (await call(who, 'POST', `/chats/${chatId}/invites`, options)).body;
  const join = (who: Account, code: string) =>
    call(who, 'POST', `/invites/${code}/join`);
  const stranger = () => register(app.base, `i_stranger${strangers++}`);
  const waiting = async () =>
    (await call(owner, 'GET', `/chats/${chatId}/invites`)).body.requests.map(
      (r: any) => r.user.Id,
    );

  beforeAll(async () => {
    app = await startApp();
    owner = await register(app.base, 'i_owner');
    admin = await register(app.base, 'i_admin');
    member = await register(app.base, 'i_member');
    await openToGroups(app.base, admin, member);
    for (const [name, account] of Object.entries({ owner, admin, member })) {
      sockets[name] = await connect(app.base, account);
    }
    const created = await ask('owner', 'group.create', {
      title: 'Hikers',
      memberIds: [admin.id, member.id],
    });
    chatId = created.chat.id;
    await ask('owner', 'group.role', {
      chatId,
      userId: admin.id,
      role: 'admin',
    });
  });

  afterAll(async () => {
    Object.values(sockets).forEach((s) => s.socket.close());
    await app.close();
  });

  it('lets only admins see, make and revoke links', async () => {
    const outsider = await stranger();
    const invite = await create({}, admin);
    for (const who of [member, outsider]) {
      for (const [method, path] of [
        ['GET', 'invites'],
        ['POST', 'invites'],
        ['DELETE', `invites/${invite.id}`],
        ['POST', `join-requests/${outsider.id}`],
        ['DELETE', `join-requests/${outsider.id}`],
      ]) {
        const refused = await call(who, method, `/chats/${chatId}/${path}`);
        expect(refused.status, `${method} ${path}`).toBe(400);
      }
    }
    const listed = await call(owner, 'GET', `/chats/${chatId}/invites`);
    expect(listed.body.invites).toEqual([invite]);
    expect(invite).toMatchObject({ expiresAt: null, needsApproval: false });
    expect(invite.code).toMatch(/^[\w-]{22}$/);
  });

  it('refuses settings it does not know', async () => {
    for (const bad of [{ expiresIn: 'toString' }, { needsApproval: 'yes' }]) {
      const refused = await call(
        owner,
        'POST',
        `/chats/${chatId}/invites`,
        bad,
      );
      expect(refused.status).toBe(400);
    }
  });

  it('shows the group before joining, then lets the person in once', async () => {
    const { code, id } = await create();
    const guest = await stranger();
    expect((await call(guest, 'GET', `/invites/${code}`)).body).toEqual({
      chatId,
      title: 'Hikers',
      avatarUrl: null,
      memberCount: 3,
      needsApproval: false,
      state: 'open',
    });
    // Two taps at once make one member and one line.
    const [a, b] = await Promise.all([join(guest, code), join(guest, code)]);
    expect([a.body.state, b.body.state]).toEqual(['member', 'member']);

    const c = await connect(app.base, guest);
    const page = await c.socket
      .timeout(5000)
      .emitWithAck('messages.page', { chatId });
    expect(page.messages.map((m: any) => m.system)).toEqual([
      expect.objectContaining({ type: 'group.joined', actorId: guest.id }),
    ]);
    c.socket.close();
    expect((await view('member')).members).toHaveLength(4);
    const { invites } = (await call(owner, 'GET', `/chats/${chatId}/invites`))
      .body;
    expect(invites.find((i: any) => i.id === id).joins).toBe(1);
  });

  it('needs a session', async () => {
    const { code } = await create();
    expect((await api(app.base, '', `/invites/${code}`)).status).toBe(401);
  });

  it('stops at revoking and at the end date, with one answer for every dead link', async () => {
    const guest = await stranger();
    const revoked = await create();
    const expired = await create({ expiresIn: '1d' });
    expect(Date.parse(expired.expiresAt) - Date.now()).toBeGreaterThan(
      23 * 60 * 60 * 1000,
    );
    await call(owner, 'DELETE', `/chats/${chatId}/invites/${revoked.id}`);
    await app.app
      .get(DataSource)
      .query(
        `UPDATE group_invite SET "expiresAt" = now() - interval '1 second' WHERE id = $1`,
        [expired.id],
      );
    const answers = [
      await call(guest, 'GET', `/invites/${revoked.code}`),
      await join(guest, revoked.code),
      await join(guest, expired.code),
      await join(guest, 'nosuchcode'),
    ];
    expect(answers.map((x) => x.status)).toEqual([404, 404, 404, 404]);
    expect(new Set(answers.map((x) => x.body.message)).size).toBe(1);
    const { invites } = (await call(owner, 'GET', `/chats/${chatId}/invites`))
      .body;
    const ids = invites.map((i: any) => i.id);
    expect(ids).not.toContain(revoked.id);
    expect(ids).not.toContain(expired.id);
  });

  it('holds people for approval, and tells only the admins', async () => {
    const { code } = await create({ needsApproval: true });
    const [yes, no] = [await stranger(), await stranger()];
    sockets.member.events.length = 0;
    sockets.admin.events.length = 0;
    expect((await join(yes, code)).body.state).toBe('waiting');
    expect((await join(yes, code)).body.state).toBe('waiting');
    expect((await join(no, code)).body.state).toBe('waiting');

    expect(await waiting()).toEqual([yes.id, no.id]);
    expect((await view('admin')).joinRequests).toBe(2);
    expect((await view('member')).joinRequests).toBe(0);
    expect(
      sockets.admin
        .updates()
        .filter((u) => u.type === 'chat.new')
        .map((u) => u.data.chat.joinRequests),
    ).toEqual([1, 2]);
    expect(sockets.member.updates()).toEqual([]);

    const path = `/chats/${chatId}/join-requests`;
    expect((await call(admin, 'POST', `${path}/${yes.id}`)).status).toBe(204);
    // One person is still waiting: the change everyone hears of says so to the admins only.
    const told = (who: string) =>
      sockets[who]
        .updates()
        .filter((u) => u.type === 'chat.new')
        .at(-1)?.data.chat.joinRequests;
    await expect.poll(() => told('admin')).toBe(1);
    await expect.poll(() => told('member')).toBe(0);
    // Running another group doesn't show who is waiting here.
    const mine = await ask('member', 'group.create', {
      title: 'Mine',
      memberIds: [owner.id, admin.id],
    });
    expect(mine.ok).toBe(true);
    const { chats } = await ask('member', 'chats.list', {});
    expect(chats.find((c: any) => c.id === chatId).joinRequests).toBe(0);
    expect((await call(admin, 'DELETE', `${path}/${no.id}`)).status).toBe(204);
    expect((await call(owner, 'POST', `${path}/${no.id}`)).status).toBe(400);
    const { members, joinRequests } = await view('owner');
    const ids = members.map((m: any) => m.Id);
    expect(ids).toContain(yes.id);
    expect(ids).not.toContain(no.id);
    expect(joinRequests).toBe(0);

    // Turned down: not again with this link, but a new one is a new chance.
    expect((await join(no, code)).body.state).toBe('declined');
    expect((await join(no, (await create()).code)).body.state).toBe('member');
  });

  it('lets someone who is waiting in through a link that needs no approval', async () => {
    const guest = await stranger();
    await join(guest, (await create({ needsApproval: true })).code);
    expect(await waiting()).toContain(guest.id);
    const { code } = await create();
    expect((await call(guest, 'GET', `/invites/${code}`)).body.state).toBe(
      'open',
    );
    expect((await join(guest, code)).body.state).toBe('member');
    expect(await waiting()).not.toContain(guest.id);
    expect((await view('admin')).joinRequests).toBe(0);
  });

  it('asks an admin before someone who was removed comes back', async () => {
    const { code } = await create();
    const guest = await stranger();
    await join(guest, code);
    await ask('owner', 'group.remove', { chatId, userId: guest.id });
    expect((await call(guest, 'GET', `/invites/${code}`)).body).toMatchObject({
      state: 'open',
      needsApproval: true,
    });
    expect((await join(guest, code)).body.state).toBe('waiting');

    // Added by hand meanwhile: nothing is left waiting.
    await openToGroups(app.base, guest);
    await ask('owner', 'group.add', { chatId, userIds: [guest.id] });
    expect(await waiting()).not.toContain(guest.id);

    // Leaving is their own choice, so they can come straight back.
    const c = await connect(app.base, guest);
    await c.socket.timeout(5000).emitWithAck('group.leave', { chatId });
    c.socket.close();
    expect((await join(guest, code)).body.state).toBe('member');
  });

  it('slows down someone who keeps joining and leaving', async () => {
    const { code } = await create();
    const guest = await stranger();
    const answers = await Promise.all(
      Array.from({ length: 22 }, () => join(guest, code)),
    );
    expect(answers.filter((x) => x.status === 200)).toHaveLength(20);
    expect(answers.find((x) => x.status !== 200)).toMatchObject({
      status: 429,
      body: {
        message: expect.stringMatching(/^You've joined a lot of groups/),
      },
    });
  });

  it('stops at the group size, and at ten links', async () => {
    const { code } = await create();
    const db = app.app.get(DataSource);
    const { length } = (await view('owner')).members;
    await db.query(
      `WITH u AS (INSERT INTO "user" (username, email, password)
         SELECT 'i_fill' || n, 'i_fill' || n || '@e2e.test', 'x' FROM generate_series(1, $2::int) n RETURNING "Id")
       INSERT INTO chat_member ("chatId", "userId") SELECT $1, "Id" FROM u`,
      [chatId, 256 - length],
    );
    expect((await join(await stranger(), code)).body.state).toBe('full');
    await db.query(`DELETE FROM "user" WHERE username LIKE 'i_fill%'`);

    let last = await call(owner, 'POST', `/chats/${chatId}/invites`, {});
    for (let i = 0; i < 10 && last.status === 201; i++) {
      last = await call(owner, 'POST', `/chats/${chatId}/invites`, {});
    }
    expect(last.status).toBe(400);
    const listed = await call(owner, 'GET', `/chats/${chatId}/invites`);
    expect(listed.body.invites).toHaveLength(10);
  });

  it('dies with the group', async () => {
    const { invites } = (await call(owner, 'GET', `/chats/${chatId}/invites`))
      .body;
    await ask('owner', 'group.delete', { chatId });
    expect((await join(await stranger(), invites[0].code)).status).toBe(404);
  });
});
