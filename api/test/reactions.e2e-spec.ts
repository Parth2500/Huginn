import { randomUUID } from 'crypto';
import {
  accept,
  Account,
  ask,
  connect,
  openToGroups,
  pause,
  register,
  startApp,
  TestApp,
} from './helpers';

/** Reactions (product-spec.md §10): one per person per message. */
describe('reactions', () => {
  let t: TestApp;
  let ana: Account;
  let ben: Account;
  let cy: Account;
  const sockets: { socket: { disconnect(): void } }[] = [];
  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  type Client = Awaited<ReturnType<typeof connect>>;
  const say = (client: Client, target: object, text: string) =>
    ask(client.socket, 'message.send', {
      ...target,
      text,
      clientMessageId: randomUUID(),
    });
  const react = (client: Client, messageId: number, emoji: unknown) =>
    ask(client.socket, 'message.react', { messageId, emoji });
  /** What the message's reactions are when the chat is opened. */
  const stored = async (client: Client, chatId: number, messageId: number) =>
    (await ask(client.socket, 'chat.open', { chatId })).messages.find(
      (m: any) => m.id === messageId,
    ).reactions;
  const heard = (client: Client, messageId: number) =>
    client
      .updates()
      .filter(
        (u: any) =>
          u.type === 'message.reactions' && u.data.messageId === messageId,
      )
      .map((u: any) => u.data.reactions);

  beforeAll(async () => {
    t = await startApp();
    ana = await register(t.base, 'ana.react');
    ben = await register(t.base, 'ben.react');
    cy = await register(t.base, 'cy.react');
    await openToGroups(t.base, ana, ben, cy);
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  const group = async (owner: Client, ...members: Account[]) =>
    (
      await ask(owner.socket, 'group.create', {
        title: 'Crew',
        memberIds: members.map((m) => m.id),
      })
    ).chat.id as number;

  it('adds, replaces and removes a reaction, for everyone', async () => {
    const a = await open(ana);
    const b = await open(ben);
    const chatId = await group(a, ben, cy);
    const { message } = await say(a, { chatId }, 'lunch?');
    expect(message.reactions).toEqual([]);

    expect(await react(b, message.id, '👍')).toEqual({ ok: true });
    await react(a, message.id, '👍');
    expect(await stored(a, chatId, message.id)).toEqual([
      { emoji: '👍', userIds: [ben.id, ana.id] },
    ]);
    await react(b, message.id, '❤️');
    expect(await stored(b, chatId, message.id)).toEqual([
      { emoji: '👍', userIds: [ana.id] },
      { emoji: '❤️', userIds: [ben.id] },
    ]);
    await react(b, message.id, null);
    await pause(200);
    expect(heard(a, message.id)).toHaveLength(4);
    expect(heard(a, message.id).at(-1)).toEqual([
      { emoji: '👍', userIds: [ana.id] },
    ]);

    // The same again tells nobody.
    await react(a, message.id, '👍');
    await pause(100);
    expect(heard(b, message.id)).toHaveLength(4);
  });

  it('keeps everyone right when several react at once', async () => {
    const [a, b, c] = [await open(ana), await open(ben), await open(cy)];
    const chatId = await group(a, ben, cy);
    const { message } = await say(a, { chatId }, 'all together');
    await Promise.all([a, b, c].map((x) => react(x, message.id, '🎉')));
    await pause(200);
    for (const client of [a, b, c]) {
      const [last] = heard(client, message.id).at(-1);
      expect([...last.userIds].sort()).toEqual([ana.id, ben.id, cy.id].sort());
    }
  });

  it('takes only one emoji, on a message you can see', async () => {
    const a = await open(ana);
    const c = await open(cy);
    const chatId = await group(a, ben, cy);
    const { message } = await say(a, { chatId }, 'hm');
    for (const bad of ['ok', '👍👍', '', undefined, 7]) {
      expect((await react(a, message.id, bad)).ok).toBe(false);
    }
    const late = await register(t.base, 'late.react');
    await openToGroups(t.base, late);
    const l = await open(late);
    expect((await react(l, message.id, '👍')).error).toMatch(/be found/);
    await ask(a.socket, 'group.add', { chatId, userIds: [late.id] });
    // From before they joined: not theirs to see, react to or hear about.
    expect((await react(l, message.id, '👍')).error).toMatch(/be found/);
    await react(a, message.id, '👍');
    await pause(100);
    expect(heard(l, message.id)).toEqual([]);

    const [system] = (
      await ask(a.socket, 'chat.open', { chatId })
    ).messages.filter((m: any) => m.kind === 'system');
    expect((await react(a, system.id, '👍')).ok).toBe(false);
    await ask(c.socket, 'group.leave', { chatId });
    expect((await react(c, message.id, '👍')).ok).toBe(false);
  });

  it('goes with the message when it is deleted for everyone', async () => {
    const a = await open(ana);
    const chatId = await group(a, ben, cy);
    const { message } = await say(a, { chatId }, 'oops');
    await react(a, message.id, '😮');
    await ask(a.socket, 'message.delete', {
      messageIds: [message.id],
      scope: 'all',
    });
    expect(await stored(a, chatId, message.id)).toEqual([]);
    expect((await react(a, message.id, '😮')).ok).toBe(false);
  });

  it('stays unseen by someone who blocked you, without telling you', async () => {
    const dee = await register(t.base, 'dee.react');
    const eli = await register(t.base, 'eli.react');
    const d = await open(dee);
    const e = await open(eli);
    const { message, chatId } = await say(d, { toUserId: eli.id }, 'hi');
    // A request can't be reacted to before it's accepted: that would tell its sender.
    expect((await react(e, message.id, '👍')).ok).toBe(false);
    await accept(e.socket, chatId);
    await react(d, message.id, '👍');
    await ask(e.socket, 'user.block', { userId: dee.id });
    expect((await react(e, message.id, '👍')).error).toMatch(/Unblock/);

    const second = await say(e, { chatId }, 'x');
    expect(second.ok).toBe(false);
    const before = heard(e, message.id).length;
    // Changing one they had seen takes it away for them; the new one is only yours.
    expect(await react(d, message.id, '😂')).toEqual({ ok: true });
    await pause(100);
    expect(heard(e, message.id).slice(before)).toEqual([[]]);
    expect(await react(d, message.id, '😢')).toEqual({ ok: true });
    await pause(100);
    expect(heard(e, message.id)).toHaveLength(before + 1);
    expect(await stored(e, chatId, message.id)).toEqual([]);
    expect(await stored(d, chatId, message.id)).toEqual([
      { emoji: '😢', userIds: [dee.id] },
    ]);
  });
});
