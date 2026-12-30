import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  Account,
  ask,
  connect,
  deleteAccount,
  exportedMessage,
  openToGroups,
  pause,
  register,
  startApp,
  TestApp,
} from './helpers';

/** Saved messages (product-spec.md §10): yours alone, and only while you can see the message. */
describe('saved messages', () => {
  let t: TestApp;
  let ana: Account;
  let ben: Account;
  let cy: Account;
  let dan: Account;
  const sockets: { socket: { disconnect(): void } }[] = [];
  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  type Client = Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    t = await startApp();
    ana = await register(t.base, 'ana.save');
    ben = await register(t.base, 'ben.save');
    cy = await register(t.base, 'cy.save');
    dan = await register(t.base, 'dan.save');
    await openToGroups(t.base, ana, ben, cy, dan);
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  const say = async (client: Client, chatId: number, text: string) =>
    (
      await ask(client.socket, 'message.send', {
        chatId,
        text,
        clientMessageId: randomUUID(),
      })
    ).message.id as number;
  const save = (client: Client, messageIds: number[], saved = true) =>
    ask(client.socket, 'message.save', { messageIds, saved });
  const list = (client: Client, before?: number) =>
    ask(client.socket, 'saved.list', { before });
  const texts = async (client: Client) =>
    (await list(client)).saved.map((s: any) => s.message.text);
  const group = async (owner: Client, ...members: Account[]) =>
    (
      await ask(owner.socket, 'group.create', {
        title: 'Crew',
        memberIds: members.map((m) => m.id),
      })
    ).chat.id as number;
  const heard = (client: Client) =>
    client
      .updates()
      .filter((u: any) => u.type === 'message.saved')
      .map((u: any) => u.data);

  it('keeps messages for you alone, on all your devices, newest save first', async () => {
    const [a, tablet, b] = [await open(ana), await open(ana), await open(ben)];
    const chatId = await group(a, ben, cy);
    const one = await say(a, chatId, 'one');
    const two = await say(b, chatId, 'two');
    expect(await save(a, [two])).toEqual({ ok: true });
    await save(a, [one]);
    await save(a, [one]); // again: nothing new to tell
    expect(await texts(a)).toEqual(['one', 'two']);
    const page = await list(a);
    expect(page.next).toBeNull();
    expect(page.saved[0].message).toMatchObject({ chatId, saved: true });
    expect(page.chats.map((c: any) => c.id)).toEqual([chatId]);
    await pause(200);
    expect(heard(tablet)).toEqual([
      { chatId, messageIds: [two], saved: true },
      { chatId, messageIds: [one], saved: true },
    ]);

    const flags = async (client: Client) =>
      (await ask(client.socket, 'chat.open', { chatId })).messages
        .filter((m: any) => m.kind === 'text')
        .map((m: any) => m.saved);
    expect(await flags(a)).toEqual([true, true]);
    expect(await flags(b)).toEqual([false, false]);
    expect(await texts(b)).toEqual([]);
    expect(heard(b)).toEqual([]);

    await save(a, [one, two], false);
    expect(await texts(a)).toEqual([]);
  });

  it('takes only messages you can see, all or none', async () => {
    const [a, b, c] = [await open(ana), await open(ben), await open(cy)];
    const chatId = await group(a, ben, dan);
    const early = await say(a, chatId, 'before cy');
    expect((await save(c, [early])).ok).toBe(false);
    await ask(a.socket, 'group.add', { chatId, userIds: [cy.id] });
    expect((await save(c, [early])).ok).toBe(false);
    const later = await say(a, chatId, 'after cy');
    expect((await save(c, [early, later])).ok).toBe(false);
    expect(await texts(c)).toEqual([]);
    expect((await save(c, [later])).ok).toBe(true);
    const system = (await ask(b.socket, 'chat.open', { chatId })).messages.find(
      (m: any) => m.kind === 'system',
    );
    expect((await save(b, [system.id])).ok).toBe(false);
    expect((await save(b, [])).ok).toBe(false);
    expect(
      (await ask(b.socket, 'message.save', { messageIds: [later] })).ok,
    ).toBe(false);
  });

  it('loses a message once it is deleted or cleared, and keeps it after leaving', async () => {
    const [a, b] = [await open(ana), await open(ben)];
    const chatId = await group(a, ben, cy);
    const ids = [];
    for (const text of ['w', 'x', 'y', 'z']) {
      ids.push(await say(a, chatId, text));
    }
    await save(b, ids);
    expect(await texts(b)).toEqual(['z', 'y', 'x', 'w']);
    await ask(a.socket, 'message.delete', {
      messageIds: [ids[3]],
      scope: 'all',
    });
    await ask(b.socket, 'message.delete', {
      messageIds: [ids[2]],
      scope: 'me',
    });
    expect(await texts(b)).toEqual(['x', 'w']);
    await ask(b.socket, 'group.leave', { chatId });
    expect(await texts(b)).toEqual(['x', 'w']);
    expect((await list(b)).chats.map((c: any) => c.id)).toEqual([chatId]);
    await ask(b.socket, 'chat.state', { chatIds: [chatId], clear: true });
    expect(await texts(b)).toEqual([]);
  });

  it('comes a page at a time', async () => {
    const a = await open(ana);
    const chatId = await group(a, ben, cy);
    const ids: number[] = [];
    for (let i = 0; i < 32; i++) {
      ids.push(await say(a, chatId, `n${i}`));
    }
    await save(a, ids);
    const first = await list(a);
    expect(first.saved).toHaveLength(30);
    const second = await list(a, first.next);
    const all = [...first.saved, ...second.saved].map((s) => s.message.id);
    expect(second.next).toBeNull();
    expect(all).toEqual([...ids].reverse());
  });

  it('shows in your export, and goes with your account', async () => {
    const eve = await register(t.base, 'eve.save');
    await openToGroups(t.base, eve);
    const [a, e] = [await open(ana), await open(eve)];
    const chatId = await group(a, eve, ben);
    const id = await say(a, chatId, 'the door code');
    await save(e, [id]);
    expect(await exportedMessage(t.base, eve, id)).toMatchObject({
      text: 'the door code',
      savedAt: expect.any(String),
    });
    expect(await exportedMessage(t.base, ana, id)).not.toHaveProperty(
      'savedAt',
    );
    expect((await deleteAccount(t.base, eve)).status).toBe(200);
    expect(
      await t.app
        .get(DataSource)
        .query('SELECT 1 FROM saved_message WHERE "userId" = $1', [eve.id]),
    ).toEqual([]);
  });
});
