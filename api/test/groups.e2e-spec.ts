import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import {
  Account,
  connect,
  once,
  openToGroups,
  register,
  startApp,
  TestApp,
} from './helpers';

describe('Running a group (1.7)', () => {
  let app: TestApp;
  let owner: Account;
  let admin: Account;
  let member: Account;
  let late: Account;
  const sockets: Record<string, Awaited<ReturnType<typeof connect>>> = {};
  let chatId: number;

  const ask = (who: string, event: string, data: object) =>
    sockets[who].socket.timeout(5000).emitWithAck(event, data);
  const say = (who: string, text: string) =>
    ask(who, 'message.send', { chatId, text, clientMessageId: randomUUID() });
  const view = async (who: string) =>
    (await ask(who, 'chat.get', { chatId })).chat;
  const history = async (who: string) =>
    (await ask(who, 'messages.page', { chatId })).messages.map(
      (m: any) => m.text ?? m.system.type,
    );

  beforeAll(async () => {
    app = await startApp();
    owner = await register(app.base, 'g_owner');
    admin = await register(app.base, 'g_admin');
    member = await register(app.base, 'g_member');
    late = await register(app.base, 'g_late');
    await openToGroups(app.base, admin, member, late);
    for (const [name, account] of Object.entries({
      owner,
      admin,
      member,
      late,
    })) {
      sockets[name] = await connect(app.base, account);
    }
    const created = await ask('owner', 'group.create', {
      title: 'Crew',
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

  it('lets only the allowed roles act', async () => {
    const refused = [
      await ask('member', 'group.update', { chatId, title: 'Mine' }),
      await ask('member', 'group.add', { chatId, userIds: [late.id] }),
      await ask('admin', 'group.remove', { chatId, userId: owner.id }),
      await ask('admin', 'group.role', {
        chatId,
        userId: member.id,
        role: 'admin',
      }),
      await ask('admin', 'group.settings', { chatId, send: 'admins' }),
      await ask('admin', 'group.delete', { chatId }),
      await ask('late', 'group.update', { chatId, title: 'Stranger' }),
    ];
    expect(refused.map((r) => r.ok)).toEqual(refused.map(() => false));

    expect(
      (await ask('admin', 'group.update', { chatId, title: 'Launch crew' })).ok,
    ).toBe(true);
    expect((await view('member')).title).toBe('Launch crew');
  });

  it("gives each person their own view of a change, not someone else's", async () => {
    const created = await ask('owner', 'group.create', {
      title: 'Views',
      memberIds: [admin.id, member.id, late.id],
    });
    const id = created.chat.id;
    const post = async (who: string) =>
      (
        await ask(who, 'message.send', {
          chatId: id,
          text: `from ${who}`,
          clientMessageId: randomUUID(),
        })
      ).message.id;
    await post('owner');
    await post('admin');
    await ask('member', 'chat.state', { chatIds: [id], clear: true });
    await ask('member', 'chat.state', { chatIds: [id], mute: 'always' });
    await post('owner');
    await ask('admin', 'chat.state', { chatIds: [id], pin: true });
    await ask('owner', 'group.role', {
      chatId: id,
      userId: admin.id,
      role: 'admin',
    });
    await ask('owner', 'group.remove', { chatId: id, userId: late.id });

    const announced = (who: string) =>
      sockets[who]
        .updates()
        .filter((u) => u.type === 'chat.new' && u.data.chat.id === id)
        .at(-1)?.data.chat;
    for (const who of ['owner', 'admin', 'member', 'late']) {
      const { chat } = await ask(who, 'chat.get', { chatId: id });
      expect(announced(who)).toEqual(chat);
    }
    expect(announced('owner').unreadCount).toBe(0);
    expect(announced('admin').unreadCount).toBe(1);
    expect(announced('member').unreadCount).toBe(1);
    expect(announced('late').members).toEqual([]);

    // Added again, they keep what is theirs and start from here.
    await ask('late', 'chat.state', { chatIds: [id], mute: 'always' });
    await ask('owner', 'group.add', { chatId: id, userIds: [late.id] });
    const back = (await ask('late', 'chat.get', { chatId: id })).chat;
    expect(announced('late')).toEqual(back);
    expect(back.me.mutedUntil).not.toBeNull();
    expect(back.me.status).toBe('active');
    expect(back.unreadCount).toBe(0);
  });

  it('takes a group photo only from someone allowed to edit', async () => {
    const upload = (who: Account, bytes: number[]) => {
      const body = new FormData();
      body.append('avatar', new Blob([new Uint8Array(bytes)]), 'p.png');
      return fetch(`${app.base}/api/chats/${chatId}/photo`, {
        method: 'POST',
        headers: { cookie: who.cookie },
        body,
      });
    };
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
    expect((await upload(member, png)).status).toBe(400);
    expect((await upload(admin, [1, 2, 3])).status).toBe(400);
    expect((await upload(admin, png)).status).toBe(204);
    expect((await view('member')).avatarUrl).toMatch(/avatars\/group-/);
    const removed = await fetch(`${app.base}/api/chats/${chatId}/photo`, {
      method: 'DELETE',
      headers: { cookie: admin.cookie },
    });
    expect(removed.status).toBe(204);
  });

  it('turns a group into announcements', async () => {
    await ask('owner', 'group.settings', { chatId, send: 'admins' });
    expect((await say('member', 'no')).ok).toBe(false);
    expect((await say('admin', 'yes')).ok).toBe(true);
    await ask('owner', 'group.settings', { chatId, send: 'all' });
  });

  it('shows new members history from when they joined', async () => {
    await ask('admin', 'group.add', { chatId, userIds: [late.id] });
    expect(await history('late')).toEqual(['group.added']);
    expect((await view('late')).members).toHaveLength(4);
  });

  it('leaves a removed person with what they had, and nothing after', async () => {
    await say('owner', 'before');
    await ask('admin', 'group.remove', { chatId, userId: late.id });
    await say('owner', 'after');

    const chat = await view('late');
    expect(chat.me.status).toBe('removed');
    expect(chat.members).toEqual([]);
    expect(chat.unreadCount).toBe(0);
    expect(chat.lastMessage.system.type).toBe('group.removed');
    expect((await history('late'))[0]).toBe('group.removed');
    expect(await history('late')).not.toContain('after');
    expect((await ask('late', 'chat.open', { chatId })).ok).toBe(true);
    expect((await say('late', 'let me in')).ok).toBe(false);

    // They can delete it, and it stays deleted while the group carries on.
    expect(
      (await ask('late', 'chat.state', { chatIds: [chatId], delete: true })).ok,
    ).toBe(true);
    await say('owner', 'more');
    const list = await ask('late', 'chats.list', {});
    expect(list.chats.map((c: any) => c.id)).not.toContain(chatId);
  });

  it('keeps someone who is removed typing in the other chat they have open', async () => {
    const other = await ask('owner', 'group.create', {
      title: 'Side crew',
      memberIds: [admin.id, member.id],
    });
    // They look at the first group while they are taken out of the other one.
    await ask('owner', 'chat.open', { chatId });
    await ask('admin', 'chat.open', { chatId });
    await ask('owner', 'group.remove', {
      chatId: other.chat.id,
      userId: admin.id,
    });
    const heard = once(sockets.admin.socket, 'typing', 2000);
    sockets.owner.socket.emit('typing', { chatId });
    expect((await heard).chatId).toBe(chatId);
  });

  it('makes the owner name a successor before leaving', async () => {
    expect((await ask('owner', 'group.leave', { chatId })).ok).toBe(false);
    expect(
      (await ask('owner', 'group.leave', { chatId, newOwnerId: admin.id })).ok,
    ).toBe(true);
    expect((await view('admin')).me.role).toBe('owner');
    expect((await view('owner')).me.status).toBe('left');
  });

  it('deletes the group for everyone', async () => {
    expect((await ask('admin', 'group.delete', { chatId })).ok).toBe(true);
    for (const who of ['admin', 'member', 'owner']) {
      const list = await ask(who, 'chats.list', {});
      expect(list.chats.map((c: any) => c.id)).not.toContain(chatId);
    }
    expect((await say('member', 'hello?')).ok).toBe(false);
  });
});
