import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { MAX_CLAIMS_PER_PERSON } from '../src/encryption/claim-limiter';
import {
  api,
  ask,
  connect,
  register,
  signIn,
  startApp,
  TestApp,
} from './helpers';

/** The device registry and one-time key packages (architecture.md §7). Packages are opaque here. */
describe('encryption devices and key packages', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.close());

  const pkg = (name: string) => Buffer.from(name).toString('base64');
  const send = (cookie: string, method: string, path: string, body: object) =>
    api(t.base, cookie, `/encryption/${path}`, {
      method,
      body: JSON.stringify(body),
    });
  const newSecret = () => randomBytes(32).toString('base64url');
  const device = async (cookie: string, secret = newSecret()) =>
    (await (await send(cookie, 'PUT', 'device', { secret })).json()) as {
      id: number;
      keyPackages: number;
    };
  const upload = (cookie: string, ...names: string[]) =>
    send(cookie, 'POST', 'key-packages', { packages: names.map(pkg) });
  const claim = async (cookie: string, ...userIds: number[]) =>
    (
      await (
        await send(cookie, 'POST', 'key-packages/claim', { userIds })
      ).json()
    ).devices as {
      userId: number;
      deviceId: number;
      keyPackage: string | null;
    }[];

  it('has a schema that matches the entities', async () => {
    const db = t.app.get(DataSource);
    const { upQueries } = await db.driver.createSchemaBuilder().log();
    const mine = upQueries.filter((q) =>
      /"(device|key_package|message|mls_[a-z]+)"/.test(q.query),
    );
    expect(mine.map((q) => q.query)).toEqual([]);
  });

  it('knows an install by its secret, also after signing in again', async () => {
    const me = await register(t.base, 'keys.back');
    const secret = newSecret();
    const first = await device(me.cookie, secret);
    expect(first.keyPackages).toBe(0);
    expect((await device(me.cookie, secret)).id).toBe(first.id);
    await upload(me.cookie, 'back-1');

    await api(t.base, me.cookie, '/auth/logout', { method: 'POST' });
    const again = (await signIn(t.base, 'keysback@e2e.test')).cookie;
    expect(await device(again, secret)).toEqual({
      id: first.id,
      keyPackages: 1,
    });
    // Another sign-in, or another person, can't take the device over without its secret.
    const other = (await signIn(t.base, 'keysback@e2e.test')).cookie;
    expect((await device(other)).id).not.toBe(first.id);
    const stranger = await register(t.base, 'keys.thief');
    expect((await device(stranger.cookie, secret)).id).not.toBe(first.id);
    expect((await device(again, secret)).keyPackages).toBe(1);

    for (const bad of [{}, { secret: 'short' }, { id: first.id }]) {
      expect((await send(again, 'PUT', 'device', bad)).status).toBe(400);
    }
  });

  it('hands each package out once, even to two people at the same time', async () => {
    const [me, ann, bob] = await Promise.all(
      ['keys.owner', 'keys.ann', 'keys.bob'].map((n) => register(t.base, n)),
    );
    const mine = await device(me.cookie);
    expect(await (await upload(me.cookie, 'one', 'two')).json()).toEqual({
      keyPackages: 2,
    });

    const claims = (
      await Promise.all([claim(ann.cookie, me.id), claim(bob.cookie, me.id)])
    ).flat();
    expect(claims.map((c) => c.deviceId)).toEqual([mine.id, mine.id]);
    expect(claims.map((c) => c.keyPackage).sort()).toEqual(
      [pkg('one'), pkg('two')].sort(),
    );

    // Run out: the device is still listed, so nobody leaves it out by accident.
    expect(await claim(ann.cookie, me.id)).toEqual([
      { userId: me.id, deviceId: mine.id, keyPackage: null },
    ]);
    // Uploading a used one again doesn't bring it back.
    expect(await (await upload(me.cookie, 'one')).json()).toEqual({
      keyPackages: 0,
    });
  });

  it("claims for your own other devices, but not for the one that's asking", async () => {
    const me = await register(t.base, 'keys.self');
    const phone = (await signIn(t.base, 'keysself@e2e.test')).cookie;
    await device(me.cookie);
    const other = await device(phone);
    await upload(me.cookie, 'self-browser');
    await upload(phone, 'self-phone');
    expect(await claim(me.cookie, me.id)).toEqual([
      { userId: me.id, deviceId: other.id, keyPackage: pkg('self-phone') },
    ]);
  });

  it('leaves out signed-out devices, old packages and people who blocked you', async () => {
    const me = await register(t.base, 'keys.shy');
    const pest = await register(t.base, 'keys.pest');
    const secret = newSecret();
    const mine = await device(me.cookie, secret);
    await upload(me.cookie, 'shy-1', 'shy-2');

    const db = t.app.get(DataSource);
    await db.query(
      `UPDATE key_package SET "createdAt" = now() - interval '61 days'
        WHERE "deviceId" = $1 AND package = $2`,
      [mine.id, Buffer.from('shy-1')],
    );
    expect((await device(me.cookie, secret)).keyPackages).toBe(1);

    const c = await connect(t.base, me);
    await ask(c.socket, 'user.block', { userId: pest.id });
    expect(await claim(pest.cookie, me.id)).toEqual([]);
    await ask(c.socket, 'user.unblock', { userId: pest.id });
    c.socket.disconnect();
    expect((await claim(pest.cookie, me.id))[0].keyPackage).toBe(pkg('shy-2'));

    await upload(me.cookie, 'shy-3');
    await api(t.base, me.cookie, '/auth/logout', { method: 'POST' });
    expect(await claim(pest.cookie, me.id)).toEqual([]);
  });

  it('refuses bad uploads, and uploads before registering', async () => {
    const me = await register(t.base, 'keys.bad');
    expect((await upload(me.cookie, 'early')).status).toBe(409);
    const secret = newSecret();
    await device(me.cookie, secret);
    const post = (packages: unknown) =>
      send(me.cookie, 'POST', 'key-packages', { packages });
    expect((await post(['not base64!'])).status).toBe(400);
    expect((await post([])).status).toBe(400);
    expect((await post('b25l')).status).toBe(400);
    expect((await post([''])).status).toBe(400);
    expect((await post([Buffer.alloc(1402).toString('base64')])).status).toBe(
      400,
    );

    // A full batch of the largest packages fits; a device keeps 100 at most.
    const batch = (n: number) =>
      Array.from({ length: 50 }, (_, i) =>
        Buffer.alloc(1400, `${n}-${i};`).toString('base64'),
      );
    expect((await post(batch(1))).status).toBe(200);
    expect((await post(batch(2))).status).toBe(200);
    expect((await upload(me.cookie, 'one too many')).status).toBe(400);
    expect((await device(me.cookie, secret)).keyPackages).toBe(100);
  });

  it("stops one person from using up someone's packages", async () => {
    const me = await register(t.base, 'keys.target');
    const greedy = await register(t.base, 'keys.greedy');
    const friend = await register(t.base, 'keys.friend');
    await device(me.cookie);
    await upload(
      me.cookie,
      ...Array.from({ length: 30 }, (_, i) => `target-${i}`),
    );
    for (let i = 0; i < MAX_CLAIMS_PER_PERSON; i++) {
      expect(await claim(greedy.cookie, me.id, me.id)).toHaveLength(1);
    }
    const refused = await send(greedy.cookie, 'POST', 'key-packages/claim', {
      userIds: [me.id],
    });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await claim(friend.cookie, me.id))[0].keyPackage).not.toBeNull();
  });

  it('keeps the newest 20 devices, and always the signed-in ones', async () => {
    const me = await register(t.base, 'keys.many');
    const laptop = (await signIn(t.base, 'keysmany@e2e.test')).cookie;
    const secret = newSecret();
    const first = await device(laptop, secret);
    for (let i = 0; i < 25; i++) {
      await device(me.cookie);
    }
    const [{ count }] = await t.app
      .get(DataSource)
      .query(`SELECT count(*)::int AS count FROM device WHERE "userId" = $1`, [
        me.id,
      ]);
    expect(count).toBeLessThanOrEqual(21);
    expect((await device(laptop, secret)).id).toBe(first.id);
  });
});
