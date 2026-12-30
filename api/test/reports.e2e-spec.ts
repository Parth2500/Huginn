import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  accept,
  Account,
  api,
  ask,
  connect,
  openToGroups,
  register,
  startApp,
  TestApp,
} from './helpers';

/** Reports and the moderators' list (product-spec.md §5.3). */
describe('Reports (e2e)', () => {
  let t: TestApp;
  let ann: Account;
  let spammer: Account;
  let outsider: Account;
  let mod: Account;
  let chatId: number;
  let spamId: number;
  let annsId: number;
  type Client = Awaited<ReturnType<typeof connect>>;
  const clients: Client[] = [];
  let a: Client;
  let s: Client;

  const send = async (from: Client, target: object, text: string) => {
    const reply = await ask(from.socket, 'message.send', {
      ...target,
      clientMessageId: randomUUID(),
      text,
    });
    return reply.message as { id: number; chatId: number };
  };
  const report = (who: Account, body: object) =>
    api(t.base, who.cookie, '/reports', {
      method: 'POST',
      body: JSON.stringify({ reason: 'spam', ...body }),
    });
  const list = async (query = '') =>
    (await (await api(t.base, mod.cookie, `/reports${query}`)).json()) as {
      reports: any[];
      hasMore: boolean;
    };

  beforeAll(async () => {
    t = await startApp();
    ann = await register(t.base, 'report.ann');
    spammer = await register(t.base, 'report.spam');
    outsider = await register(t.base, 'report.out');
    mod = await register(t.base, 'report.mod');
    await t.app
      .get(DataSource)
      .query(`INSERT INTO moderator ("userId") VALUES ($1)`, [mod.id]);
    a = await connect(t.base, ann);
    s = await connect(t.base, spammer);
    clients.push(a, s);
    const spam = await send(s, { toUserId: ann.id }, 'buy my coins');
    ({ chatId, id: spamId } = spam);
    await accept(a.socket, chatId);
    annsId = (await send(a, { chatId }, 'no thanks')).id;
  });
  afterAll(async () => {
    clients.forEach((c) => c.socket.close());
    await t.close();
  });

  it('takes a report with the words as the server has them, and tells nobody else', async () => {
    // What the messages before this set off has arrived by the time this is answered.
    await ask(s.socket, 'chat.get', { chatId });
    const before = s.events.length;
    const sent = await report(ann, {
      personId: spammer.id,
      note: '  again and again  ',
      messages: [{ id: spamId, text: 'words they never wrote' }],
    });
    expect(sent.status).toBe(204);
    const { reports, hasMore } = await list();
    expect(hasMore).toBe(false);
    expect(reports[0]).toMatchObject({
      reason: 'spam',
      note: 'again and again',
      reporter: { Id: ann.id, username: 'report.ann' },
      person: { Id: spammer.id, username: 'report.spam' },
      group: null,
      closed: null,
      messages: [
        {
          id: spamId,
          text: 'buy my coins',
          sender: { id: spammer.id, username: 'report.spam' },
          verified: true,
        },
      ],
    });
    expect(JSON.stringify(reports)).not.toContain('@e2e.test');
    await ask(s.socket, 'chat.get', { chatId });
    expect(s.events.slice(before)).toEqual([]);

    // Deleting the message afterwards doesn't take the evidence away.
    await ask(s.socket, 'message.delete', {
      messageIds: [spamId],
      scope: 'all',
    });
    expect((await list()).reports[0].messages[0].text).toBe('buy my coins');
    expect(
      (
        await report(ann, {
          personId: spammer.id,
          messages: [{ id: spamId }],
        })
      ).status,
    ).toBe(400);
  });

  it('refuses messages the reporter cannot see, or that someone else wrote', async () => {
    const { id } = await send(s, { chatId }, 'more coins');
    const status = async (who: Account, body: object) =>
      (await report(who, body)).status;
    const messages = [{ id }];
    expect(await status(outsider, { personId: spammer.id, messages })).toBe(
      400,
    );
    expect(
      await status(ann, { personId: spammer.id, messages: [{ id: annsId }] }),
    ).toBe(400);
    await ask(a.socket, 'message.delete', { messageIds: [id], scope: 'me' });
    expect(await status(ann, { personId: spammer.id, messages })).toBe(400);
    expect(await status(ann, { personId: ann.id })).toBe(400);
    expect(await status(ann, {})).toBe(400);
    expect(await status(ann, { personId: 999_999 })).toBe(404);
    expect(await status(ann, { groupId: chatId })).toBe(404);
    expect(await status(ann, { personId: spammer.id, reason: 'x' })).toBe(400);
  });

  it('takes reports of a group from its members only', async () => {
    await openToGroups(t.base, ann, outsider);
    const { chat } = await ask(s.socket, 'group.create', {
      title: 'Coins!',
      memberIds: [ann.id, outsider.id],
    });
    const { id } = await send(s, { chatId: chat.id }, 'coins for all');
    expect(
      (await report(ann, { groupId: chat.id, messages: [{ id }] })).status,
    ).toBe(204);
    expect((await report(mod, { groupId: chat.id })).status).toBe(404);
    expect((await list()).reports[0]).toMatchObject({
      person: null,
      group: { id: chat.id, title: 'Coins!' },
      messages: [{ text: 'coins for all' }],
    });
    // A person's message in a group: the report says which group.
    expect(
      (await report(ann, { personId: spammer.id, messages: [{ id }] })).status,
    ).toBe(204);
    expect((await list()).reports[0]).toMatchObject({
      person: { Id: spammer.id },
      group: { title: 'Coins!' },
    });
  });

  it('marks words that only the reporter could decrypt as unverified', async () => {
    const { id } = await send(s, { chatId }, 'secret');
    // As an encrypted chat stores it.
    await t.app
      .get(DataSource)
      .query(
        `UPDATE message SET body = NULL, ciphertext = '\\x01' WHERE id = $1`,
        [id],
      );
    const messages = [{ id }];
    expect((await report(ann, { personId: spammer.id, messages })).status).toBe(
      400,
    );
    expect(
      (
        await report(ann, {
          personId: spammer.id,
          messages: [{ id, text: 'what it said' }],
        })
      ).status,
    ).toBe(204);
    expect((await list()).reports[0].messages).toMatchObject([
      { text: 'what it said', verified: false },
    ]);
  });

  it('shows reports to moderators only, and keeps the first outcome', async () => {
    const access = async (who: Account) =>
      (await api(t.base, who.cookie, '/reports/access')).json();
    const { reports } = await list();
    expect(await access(mod)).toEqual({
      moderator: true,
      open: reports.length,
    });
    expect(await access(ann)).toEqual({ moderator: false, open: 0 });
    expect((await api(t.base, ann.cookie, '/reports')).status).toBe(403);

    const { id } = reports[0];
    const close = (who: Account, outcome: string, which = id) =>
      api(t.base, who.cookie, `/reports/${which}/close`, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      });
    expect((await close(ann, 'dismissed')).status).toBe(403);
    expect((await close(mod, 'dismissed', 999_999)).status).toBe(404);
    expect((await close(mod, 'acted')).status).toBe(204);
    expect((await close(mod, 'dismissed')).status).toBe(204);
    expect((await list()).reports.map((r) => r.id)).not.toContain(id);
    expect((await list('?closed=true')).reports).toMatchObject([
      { id, closed: { outcome: 'acted', by: { Id: mod.id } } },
    ]);
    expect((await list(`?before=${reports[1].id}`)).reports).toHaveLength(
      reports.length - 2,
    );
  });
});
