import { MessagesService } from '../src/chat/messages.service';
import { MetricsService } from '../src/metrics/metrics.service';
import { RateLimitError, RateLimiter } from '../src/rate-limits/rate-limiter';
import {
  Account,
  api,
  ask,
  connect,
  register,
  startApp,
  TestApp,
} from './helpers';

/** Server metrics (architecture.md §13). */
describe('metrics', () => {
  let t: TestApp;
  let ana: Account;
  let ben: Account;
  let address: string;

  const read = async () => {
    const response = await fetch(address);
    expect(response.status).toBe(200);
    return response.text();
  };
  /** One sample's value; 0 when it was never recorded. */
  const value = (text: string, sample: string) =>
    Number(
      text
        .split('\n')
        .find((line) => line.startsWith(`${sample} `))
        ?.slice(sample.length + 1) ?? 0,
    );

  beforeAll(async () => {
    process.env.METRICS_PORT = '0';
    t = await startApp();
    address = `http://127.0.0.1:${t.app.get(MetricsService).port}/metrics`;
    ana = await register(t.base, 'metrics_ana');
    ben = await register(t.base, 'metrics_ben');
  });

  afterAll(async () => {
    delete process.env.METRICS_PORT;
    await t.close();
  });

  it('counts connections and the people behind them', async () => {
    const tabs = [
      await connect(t.base, ana),
      await connect(t.base, ana),
      await connect(t.base, ben),
    ];
    // A phone that a push woke: nobody is looking at it.
    const cleo = await register(t.base, 'metrics_cleo');
    tabs.push(await connect(t.base, cleo, { mode: 'quiet' }));
    const text = await read();
    expect(value(text, 'huginn_connected_sockets')).toBe(3);
    expect(value(text, 'huginn_people_online')).toBe(2);
    expect(value(text, 'huginn_db_connections')).toBeGreaterThan(0);
    tabs.forEach((tab) => tab.socket.close());
    await vi.waitFor(async () =>
      expect(value(await read(), 'huginn_connected_sockets')).toBe(0),
    );
  });

  it('times realtime requests, and tells refusals from failures', async () => {
    const { socket } = await connect(t.base, ana);
    const send = (toUserId: number) =>
      ask(socket, 'message.send', {
        clientMessageId: crypto.randomUUID(),
        text: 'a very private sentence',
        toUserId,
      });
    expect((await send(ben.id)).ok).toBe(true);
    expect((await send(999_999)).ok).toBe(false);
    const broken = vi
      .spyOn(t.app.get(MessagesService), 'send')
      .mockRejectedValueOnce(new Error('disk full'));
    expect((await send(ben.id)).ok).toBe(false);
    broken.mockRestore();
    socket.close();

    const text = await read();
    for (const outcome of ['ok', 'refused', 'error']) {
      expect(
        value(
          text,
          `huginn_realtime_request_seconds_count{event="message.send",outcome="${outcome}"}`,
        ),
      ).toBe(1);
    }
    expect(
      value(text, 'huginn_db_query_seconds_count{kind="insert"}'),
    ).toBeGreaterThan(0);
    // Nothing about who or what.
    expect(text).not.toContain('private sentence');
    expect(text).not.toContain('metrics_ana');
  });

  it('counts a rate limit as a refusal, and copes with requests that answer nothing', async () => {
    const { socket } = await connect(t.base, ben);
    const problems: unknown[] = [];
    socket.on('exception', (problem) => problems.push(problem));
    const limited = vi
      .spyOn(t.app.get(RateLimiter), 'take')
      .mockImplementationOnce(() => {
        throw new RateLimitError('Slow down.', 2);
      });
    const answer = await ask(socket, 'chats.list', {});
    limited.mockRestore();
    expect(answer).toMatchObject({ ok: false, retryAfter: 2 });
    socket.emit('typing', { chatId: 999_999 });
    await ask(socket, 'chats.list', {});
    socket.close();

    expect(problems).toEqual([]);
    const count = 'huginn_realtime_request_seconds_count';
    const text = await read();
    expect(value(text, `${count}{event="chats.list",outcome="refused"}`)).toBe(
      1,
    );
    expect(value(text, `${count}{event="chats.list",outcome="error"}`)).toBe(0);
  });

  it('times HTTP requests by route pattern', async () => {
    await api(t.base, ana.cookie, '/users/username-available?username=someone');
    await api(t.base, '', '/users/me');
    const text = await read();
    expect(
      value(
        text,
        'huginn_http_request_seconds_count{method="GET",route="/api/users/username-available",status="200"}',
      ),
    ).toBe(1);
    expect(
      value(
        text,
        'huginn_http_request_seconds_count{method="GET",route="none",status="401"}',
      ),
    ).toBe(1);
    expect(text).not.toContain('username=someone');
  });

  it("isn't reachable through the app's own address", async () => {
    for (const path of ['/metrics', '/api/metrics']) {
      const response = await fetch(`${t.base}${path}`, {
        headers: { cookie: ana.cookie },
      });
      expect(response.status).toBe(404);
    }
  });

  it('is off unless a port is set', async () => {
    delete process.env.METRICS_PORT;
    const quiet = await startApp();
    try {
      expect(quiet.app.get(MetricsService).port).toBeUndefined();
      expect((await fetch(`${quiet.base}/api`)).status).toBe(401);
    } finally {
      process.env.METRICS_PORT = '0';
      await quiet.close();
    }
  });
});
