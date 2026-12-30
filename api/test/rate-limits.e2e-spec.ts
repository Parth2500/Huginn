import { randomUUID } from 'crypto';
import {
  accept,
  api,
  Account,
  ask,
  connect,
  pause,
  register,
  startApp,
  TestApp,
} from './helpers';

/** Limits on sending, typing, searching and signing up (architecture.md §4.4). */
describe('Rate limits (e2e)', () => {
  let t: TestApp;
  let ann: Account;
  let bob: Account;

  beforeAll(async () => {
    t = await startApp();
    ann = await register(t.base, 'limit.ann');
    bob = await register(t.base, 'limit.bob');
  });
  afterAll(() => t.close());

  const text = (target: object, words = 'hi') => ({
    ...target,
    clientMessageId: randomUUID(),
    text: words,
  });

  it('slows down a flood of messages, and lets a retry through after the wait', async () => {
    const { socket } = await connect(t.base, ann);
    const { chatId } = await ask(
      socket,
      'message.send',
      text({ toUserId: bob.id }),
    );
    const sends = Array.from({ length: 80 }, (_, i) =>
      text({ chatId }, `flood ${i}`),
    );
    const replies = await Promise.all(
      sends.map((send) => ask(socket, 'message.send', send)),
    );
    const refused = replies.filter((reply) => !reply.ok);
    // 60 at once, less the first, and a few more for the time it took.
    expect(refused.length).toBeGreaterThan(5);
    expect(refused.length).toBeLessThanOrEqual(21);
    expect(refused[0]).toEqual({
      ok: false,
      error: "You're sending too fast. Try again in 1 second.",
      retryAfter: 1,
    });

    // Only sending waits: the rest of the app still works, and so does everyone else.
    expect(await ask(socket, 'chat.get', { chatId })).toMatchObject({
      ok: true,
    });
    await pause(1000);
    const again = sends[replies.findIndex((reply) => !reply.ok)];
    expect(await ask(socket, 'message.send', again)).toMatchObject({
      ok: true,
      message: { text: again.text },
    });
    socket.close();
  });

  it('limits how many new chats one person starts, and stores nothing past it', async () => {
    const eve = await register(t.base, 'limit.eve');
    const people: Account[] = [];
    for (let i = 0; i < 21; i++) {
      people.push(await register(t.base, `crowd${i}`));
    }
    const { socket } = await connect(t.base, eve);
    const replies: any[] = [];
    for (const person of people) {
      replies.push(
        await ask(socket, 'message.send', text({ toUserId: person.id })),
      );
    }
    expect(replies.slice(0, 20).every((reply) => reply.ok)).toBe(true);
    expect(replies[20]).toMatchObject({
      ok: false,
      error: "You've started a lot of new chats. Try again in 3 minutes.",
    });
    expect(
      await ask(socket, 'direct.open', { userId: people[20].id }),
    ).toMatchObject({ ok: true, chat: null });
    // People she already writes to, and herself, are no new chat.
    expect(
      await ask(socket, 'message.send', text({ toUserId: people[0].id })),
    ).toMatchObject({ ok: true });
    expect(
      await ask(socket, 'message.send', text({ toUserId: eve.id })),
    ).toMatchObject({ ok: true });
    socket.close();
  });

  it('passes on only some of a flood of typing', async () => {
    const cat = await register(t.base, 'limit.cat');
    const dan = await register(t.base, 'limit.dan');
    const c = await connect(t.base, cat);
    const d = await connect(t.base, dan);
    const { chatId } = await ask(
      c.socket,
      'message.send',
      text({ toUserId: dan.id }),
    );
    await accept(d.socket, chatId);
    await ask(c.socket, 'chat.open', { chatId });
    await ask(d.socket, 'chat.open', { chatId });
    for (let i = 0; i < 100; i++) {
      c.socket.emit('typing', { chatId });
    }
    await ask(c.socket, 'chat.get', { chatId });
    await pause(200);
    const heard = d.events.filter((event) => event.name === 'typing').length;
    expect(heard).toBeGreaterThanOrEqual(10);
    expect(heard).toBeLessThanOrEqual(12);
    c.socket.close();
    d.socket.close();
  });

  it('answers 429 with Retry-After to a flood of searches, per person', async () => {
    const search = (who: Account, path: string) =>
      api(t.base, who.cookie, path);
    const answers = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        // Both ways of searching count together.
        search(ann, i % 2 ? '/search?q=limit' : '/users/search?q=limit'),
      ),
    );
    const refused = answers.filter((answer) => answer.status === 429);
    expect(refused.length).toBeGreaterThan(10);
    expect(refused[0].headers.get('retry-after')).toBe('1');
    expect(await refused[0].json()).toMatchObject({
      message: "You're searching too fast. Try again in 1 second.",
    });
    expect((await search(bob, '/search?q=limit')).status).toBe(200);
  });

  it('limits username checks and sign-ups per address', async () => {
    const from = (address: string) => ({ 'x-forwarded-for': address });
    const checks = await Promise.all(
      Array.from({ length: 50 }, () =>
        fetch(`${t.base}/api/users/username-available?u=limit.new`, {
          headers: from('203.0.113.7'),
        }),
      ),
    );
    expect(checks.some((answer) => answer.status === 429)).toBe(true);

    const usual = process.env.SIGN_UPS_PER_HOUR;
    process.env.SIGN_UPS_PER_HOUR = '2';
    try {
      const signUp = (name: string, address: string) =>
        fetch(`${t.base}/api/auth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...from(address) },
          body: JSON.stringify({
            email: `${name}@e2e.test`,
            username: name,
            password: 'Secret#123',
          }),
        });
      expect((await signUp('limitone', '203.0.113.8')).status).toBe(201);
      expect((await signUp('limittwo', '203.0.113.8')).status).toBe(201);
      const third = await signUp('limitthree', '203.0.113.8');
      expect(third.status).toBe(429);
      // Half an hour, less the moment the first two took.
      expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(1700);
      expect(await third.json()).toMatchObject({
        message:
          'Too many sign-ups from your network. Try again in 30 minutes.',
      });
      expect((await signUp('limitthree', '203.0.113.9')).status).toBe(201);
    } finally {
      process.env.SIGN_UPS_PER_HOUR = usual;
    }
  });
});
