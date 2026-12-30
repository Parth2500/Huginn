import { randomUUID } from 'crypto';
import {
  accept,
  ask,
  connect,
  openToGroups,
  pause,
  register,
  startApp,
  TestApp,
} from './helpers';

/** An edit or an unsend reaches exactly the people who have the message (product-spec.md §3.3, §3.4). */
describe('who hears about a changed message', () => {
  let t: TestApp;
  type Client = Awaited<ReturnType<typeof connect>>;
  const sockets: Client[] = [];
  const person = async (name: string) => {
    const account = await register(t.base, name);
    const client = await connect(t.base, account);
    sockets.push(client);
    return { ...account, ...client };
  };
  type Person = Awaited<ReturnType<typeof person>>;
  const say = (from: Person, target: object, text: string) =>
    ask(from.socket, 'message.send', {
      ...target,
      text,
      clientMessageId: randomUUID(),
    });
  const edit = (from: Person, messageId: number, text: string) =>
    ask(from.socket, 'message.edit', { messageId, text });
  const unsend = (from: Person, ...messageIds: number[]) =>
    ask(from.socket, 'message.delete', { messageIds, scope: 'all' });
  const changes = async (who: Person, messageId: number) => {
    await pause(150);
    return who
      .updates()
      .filter(
        (u) =>
          (u.type === 'message.edited' || u.type === 'message.deleted') &&
          u.data.message.id === messageId,
      )
      .map((u) => u.data.message);
  };

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  it('reaches someone whose message request still waits', async () => {
    const [a, b] = [await person('ann.changes'), await person('bo.changes')];
    const { message } = await say(a, { toUserId: b.id }, 'oops');
    await edit(a, message.id, 'better');
    expect((await changes(b, message.id)).map((m) => m.text)).toEqual([
      'better',
    ]);
    await unsend(a, message.id);
    expect((await changes(b, message.id)).at(-1)).toMatchObject({
      deleted: true,
      text: null,
    });
  });

  it('never brings back a message you deleted or cleared', async () => {
    const [a, b] = [await person('cat.changes'), await person('dan.changes')];
    const first = await say(a, { toUserId: b.id }, 'one');
    await accept(b.socket, first.chatId);
    await ask(b.socket, 'message.delete', {
      messageIds: [first.message.id],
      scope: 'me',
    });
    await edit(a, first.message.id, 'one again');
    expect(await changes(b, first.message.id)).toEqual([]);

    const second = await say(a, { chatId: first.chatId }, 'two');
    await ask(b.socket, 'chat.state', {
      chatIds: [first.chatId],
      clear: true,
    });
    await edit(a, second.message.id, 'two again');
    expect(await changes(b, second.message.id)).toEqual([]);
    // Your own other devices do hear it.
    expect(await changes(a, second.message.id)).toHaveLength(1);
  });

  it('keeps what a blocked person wrote from the one who blocked them', async () => {
    const [a, b] = [await person('eve.changes'), await person('fin.changes')];
    const { chatId } = await say(a, { toUserId: b.id }, 'hi');
    await accept(b.socket, chatId);
    await ask(a.socket, 'user.block', { userId: b.id });
    const { message } = await say(b, { chatId }, 'let me in');
    await edit(b, message.id, 'LET ME IN');
    await unsend(b, message.id);
    expect(await changes(a, message.id)).toEqual([]);
  });

  it('keeps messages from before someone joined from them', async () => {
    const [a, b, c, d] = await Promise.all(
      ['gia.changes', 'hal.changes', 'ira.changes', 'jo.changes'].map(person),
    );
    await openToGroups(t.base, b, c, d);
    const { chat } = await ask(a.socket, 'group.create', {
      title: 'Changes',
      memberIds: [b.id, c.id],
    });
    const { message } = await say(a, { chatId: chat.id }, 'before dee');
    await ask(a.socket, 'group.add', { chatId: chat.id, userIds: [d.id] });
    await edit(a, message.id, 'still before jo');
    expect(await changes(b, message.id)).toHaveLength(1);
    expect(await changes(d, message.id)).toEqual([]);
  });
});
