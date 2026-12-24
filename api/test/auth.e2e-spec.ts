import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import {
  api,
  connect,
  once,
  register,
  signIn,
  startApp,
  TestApp,
} from './helpers';

/** Cookie sessions and the AuthProvider seam (docs/huginn/architecture.md §2.3). */
describe('sessions', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.close());

  it('signs in with an httpOnly cookie and never hands the app a token', async () => {
    await register(t.base, 'cora.auth');
    const { response, setCookie, cookie, me } = await signIn(
      t.base,
      'coraauth@e2e.test',
    );
    expect(response.status).toBe(200);
    expect(setCookie).toMatch(/^huginn_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//);
    expect(JSON.stringify(me)).not.toContain(cookie.split('=')[1]);
    expect(me.email).toBe('coraauth@e2e.test');

    const session = await api(t.base, cookie, '/auth/session');
    expect(session.status).toBe(200);
    expect((await session.json()).Id).toBe(me.Id);
  });

  it('stores only a hash of the session token', async () => {
    const { cookie, me } = await signIn(t.base, 'coraauth@e2e.test');
    const token = decodeURIComponent(cookie.split('=')[1]);
    const rows: { tokenHash: string }[] = await t.app
      .get(DataSource)
      .query('SELECT "tokenHash" FROM "session" WHERE "userId" = $1', [me.Id]);
    const hashes = rows.map((r) => r.tokenHash);
    expect(hashes).toContain(createHash('sha256').update(token).digest('hex'));
    expect(hashes).not.toContain(token);
  });

  it('gives one answer for a wrong password and an unknown email', async () => {
    const wrong = await signIn(t.base, 'coraauth@e2e.test', 'Wrong#123');
    const unknown = await signIn(t.base, 'nobody@e2e.test');
    expect(wrong.response.status).toBe(401);
    expect(unknown.response.status).toBe(401);
    expect(wrong.setCookie).toBe('');
    expect((wrong.me as any).message).toBe((unknown.me as any).message);
  });

  it('stops password guessing, even with guesses sent at once', async () => {
    await register(t.base, 'gia.auth');
    const attempt = (email: string, password: string, from: string) =>
      fetch(`${t.base}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': from,
        },
        body: JSON.stringify({ email, password }),
      });
    const guesses = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        attempt('giaauth@e2e.test', `Wrong#${i}`, '203.0.113.1'),
      ),
    );
    const statuses = guesses.map((g) => g.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);

    // The right password from another address has to wait too.
    const right = await attempt(
      'giaauth@e2e.test',
      'Secret#123',
      '203.0.113.2',
    );
    expect(right.status).toBe(429);
    expect(Number(right.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await right.json()).message).toMatch(/^Too many sign-in attempts/);
    // Everyone else can still sign in.
    const other = await attempt(
      'coraauth@e2e.test',
      'Secret#123',
      '203.0.113.1',
    );
    expect(other.status).toBe(200);
  });

  it('counts guesses over many emails against the address nginx reports', async () => {
    const guess = (i: number, from: string) =>
      fetch(`${t.base}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': from,
        },
        body: JSON.stringify({ email: `spray${i}@e2e.test`, password: 'x' }),
      });
    // The left entry is what a client made up; the proxy adds the real one on the right.
    const guesses = await Promise.all(
      Array.from({ length: 51 }, (_, i) =>
        guess(i, `192.0.2.${i}, 203.0.113.9, 10.89.0.1`),
      ),
    );
    expect(guesses.filter((g) => g.status === 429)).toHaveLength(1);
    expect((await guess(99, '203.0.113.10')).status).toBe(401);
  });

  it('refuses requests without a valid session', async () => {
    expect((await fetch(`${t.base}/api/auth/session`)).status).toBe(401);
    expect(
      (await api(t.base, 'huginn_session=forged', '/users/me')).status,
    ).toBe(401);
  });

  it('signing out ends the session over HTTP and disconnects its sockets', async () => {
    const account = await register(t.base, 'dax.auth');
    const other = await signIn(t.base, 'daxauth@e2e.test'); // a second browser
    const tab = await connect(t.base, account);
    const otherTab = await connect(t.base, {
      ...account,
      cookie: other.cookie,
    });

    const ended = once(tab.socket, 'unauthorized');
    const out = await api(t.base, account.cookie, '/auth/logout', {
      method: 'POST',
    });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ provider: 'local', redirectTo: null });
    expect(out.headers.getSetCookie()[0]).toMatch(/huginn_session=;/);
    expect((await ended).message).toBe('You signed out.');
    await new Promise((r) => setTimeout(r, 200));
    expect(tab.socket.connected).toBe(false);

    expect((await api(t.base, account.cookie, '/users/me')).status).toBe(401);
    // Only that browser signed out.
    expect(otherTab.socket.connected).toBe(true);
    expect((await api(t.base, other.cookie, '/users/me')).status).toBe(200);
    otherTab.socket.disconnect();

    // Signing out twice, or with no session, is fine.
    expect(
      (await api(t.base, account.cookie, '/auth/logout', { method: 'POST' }))
        .status,
    ).toBe(200);
  });

  it('refuses changes and sockets from another site', async () => {
    const account = await register(t.base, 'eli.auth');
    const foreign = { origin: 'https://evil.example' };
    const login = await fetch(`${t.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...foreign },
      body: JSON.stringify({
        email: 'eliauth@e2e.test',
        password: 'Secret#123',
      }),
    });
    expect(login.status).toBe(403);
    const patch = await api(t.base, account.cookie, '/users/me', {
      method: 'PATCH',
      headers: foreign,
      body: JSON.stringify({ bio: 'hijacked' }),
    });
    expect(patch.status).toBe(403);
    const crossSite = await api(t.base, account.cookie, '/users/me', {
      method: 'PATCH',
      headers: { 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ bio: 'hijacked' }),
    });
    expect(crossSite.status).toBe(403);
    const fromApp = await api(t.base, account.cookie, '/users/me', {
      method: 'PATCH',
      headers: { origin: 'http://localhost:4200' },
      body: JSON.stringify({ bio: 'mine' }),
    });
    expect(fromApp.status).toBe(200);

    const { io } = await import('socket.io-client');
    const socket = io(t.base, {
      extraHeaders: { cookie: account.cookie, ...foreign },
      transports: ['websocket'],
    });
    expect((await once(socket, 'unauthorized')).message).toContain('Sign in');
    socket.disconnect();
  });

  it('ends a session that has expired', async () => {
    const account = await register(t.base, 'fen.auth');
    await t.app
      .get(DataSource)
      .query(
        `UPDATE "session" SET "expiresAt" = now() - interval '1 second' WHERE "userId" = $1`,
        [account.id],
      );
    expect((await api(t.base, account.cookie, '/users/me')).status).toBe(401);
  });
});
