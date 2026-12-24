import { randomUUID } from 'crypto';
import {
  Account,
  accept,
  api,
  ask,
  connect,
  openToGroups,
  register,
  startApp,
  TestApp,
} from './helpers';

/** Grouped search (product-spec.md §2.1; architecture.md §6.2). */
describe('grouped search', () => {
  let t: TestApp;
  let me: Account;
  let ally: Account;
  const sockets: { socket: { disconnect(): void } }[] = [];
  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  const search = async (q: string, limit = '') =>
    (
      await api(
        t.base,
        me.cookie,
        `/search?q=${encodeURIComponent(q)}${limit && `&limit=${limit}`}`,
      )
    ).json();
  const names = (list: { username: string }[]) => list.map((u) => u.username);

  beforeAll(async () => {
    t = await startApp();
    me = await register(t.base, 'sea.me');
    ally = await register(t.base, 'sea.ally');
    const mine = await open(me);
    const theirs = await open(ally);
    const sent = await ask(mine.socket, 'message.send', {
      toUserId: ally.id,
      text: 'hi',
      clientMessageId: randomUUID(),
    });
    await accept(theirs.socket, sent.message.chatId);
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });

  it('splits people into contacts and new people, and finds groups by name or member', async () => {
    const stranger = await register(t.base, 'sea.stranger');
    const third = await register(t.base, 'sea.third');
    await openToGroups(t.base, third);
    const mine = await open(me);
    const made = await ask(mine.socket, 'group.create', {
      title: 'Hiking club',
      memberIds: [ally.id, third.id],
    });
    expect(made.error).toBeUndefined();

    const byUser = await search('sea.');
    // Sharing a group makes you contacts too.
    expect(names(byUser.contacts).sort()).toEqual(['sea.ally', 'sea.third']);
    expect(names(byUser.people)).toEqual(['sea.stranger']);
    expect(byUser.hasMore).toEqual({
      contacts: false,
      groups: false,
      people: false,
    });
    // Groups match a member's name as well as their own.
    expect((await search('sea.third')).groups.map((g: any) => g.title)).toEqual(
      ['Hiking club'],
    );
    expect((await search('hiking')).groups[0]).toMatchObject({
      title: 'Hiking club',
      members: 3,
    });
    expect(stranger.id).toBeGreaterThan(0);
  });

  it('caps each group, says when there is more, and lets "Show all" ask for more', async () => {
    for (let i = 0; i < 7; i++) {
      await register(t.base, `many.person${i}`);
    }
    const first = await search('many.');
    expect(first.people).toHaveLength(5);
    expect(first.hasMore.people).toBe(true);
    const all = await search('many.', '50');
    expect(all.people).toHaveLength(7);
    expect(all.hasMore.people).toBe(false);
  });

  it('finds contacts by any part of their name from the first letters, but not strangers', async () => {
    for (const account of [ally, await register(t.base, 'sea.zed')]) {
      const changed = await api(t.base, account.cookie, '/users/me', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: 'Quill Xu' }),
      });
      expect(changed.ok).toBe(true);
    }
    const found = await search('xu');
    expect(names(found.contacts)).toEqual(['sea.ally']);
    expect(found.people).toEqual([]);
    expect(names((await search('quill')).people)).toEqual(['sea.zed']);
  });

  it('hides people you blocked, and anyone who blocked you', async () => {
    const pest = await register(t.base, 'blk.pest');
    const shy = await register(t.base, 'blk.shy');
    const mine = await open(me);
    await ask(mine.socket, 'user.block', { userId: pest.id });
    const theirs = await open(shy);
    await ask(theirs.socket, 'user.block', { userId: me.id });
    expect(await search('blk.')).toMatchObject({ contacts: [], people: [] });
  });

  it('shows a stranger’s photo only if they chose Everyone', async () => {
    const quiet = await register(t.base, 'pho.quiet');
    const form = new FormData();
    form.append(
      'avatar',
      new Blob(
        [
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            'base64',
          ),
        ],
        { type: 'image/png' },
      ),
      'a.png',
    );
    await fetch(`${t.base}/api/users/me/avatar`, {
      method: 'POST',
      headers: { cookie: quiet.cookie },
      body: form,
    });
    expect((await search('pho.quiet')).people[0].avatarUrl).toContain(
      '/api/uploads/avatars/',
    );
    const q = await open(quiet);
    await ask(q.socket, 'settings.update', { photoVisibility: 'contacts' });
    expect((await search('pho.quiet')).people[0].avatarUrl).toBeNull();
  });

  it('answers an empty search with empty groups', async () => {
    expect(await search('  ')).toMatchObject({
      contacts: [],
      groups: [],
      people: [],
    });
  });
});
