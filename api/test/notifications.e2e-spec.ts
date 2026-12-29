import { randomUUID } from 'crypto';
import { DeviceSender } from '../src/notifications/device-sender';
import {
  PushOutcome,
  PushSender,
  PushTarget,
} from '../src/notifications/push-sender';
import {
  Account,
  api,
  accept,
  ask,
  clockIn,
  connect,
  pause,
  register,
  signIn,
  startApp,
  TestApp,
} from './helpers';

/** Records pushes instead of sending them. `gone` makes the push service answer 410. */
class FakePushSender extends PushSender {
  sent: { target: PushTarget; payload: any }[] = [];
  gone = new Set<string>();
  get publicKey() {
    return 'test-vapid-public-key';
  }
  send(target: PushTarget, payload: object): Promise<PushOutcome> {
    this.sent.push({ target, payload });
    return Promise.resolve(this.gone.has(target.endpoint) ? 'gone' : 'sent');
  }
}

/** The same for Android devices, through FCM. */
class FakeDeviceSender extends DeviceSender {
  sent: { token: string; data: Record<string, string> }[] = [];
  gone = new Set<string>();
  get enabled() {
    return true;
  }
  send(token: string, data: Record<string, string>): Promise<PushOutcome> {
    this.sent.push({ token, data });
    return Promise.resolve(this.gone.has(token) ? 'gone' : 'sent');
  }
}

const deviceToken = (id: string) => `fcm-token-${id}-0123456789`;

const subscription = (id: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  keys: {
    p256dh:
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  },
});

/** Notifications (product-spec.md §6, architecture.md §8). */
describe('notifications', () => {
  let t: TestApp;
  const push = new FakePushSender();
  const devices = new FakeDeviceSender();
  let ana: Account;
  let ben: Account;
  let cy: Account;
  const sockets: { socket: { disconnect(): void } }[] = [];
  type Client = Awaited<ReturnType<typeof connect>>;
  const open = async (account: Account) => {
    const client = await connect(t.base, account);
    sockets.push(client);
    return client;
  };
  const say = (client: Client, target: object, text: string, extra = {}) =>
    ask(client.socket, 'message.send', {
      ...target,
      ...extra,
      text,
      clientMessageId: randomUUID(),
    });
  const notices = (client: Client) =>
    client.events.filter((e) => e.name === 'notify').map((e) => e.data);
  const settle = () => pause(250);

  let a: Client;
  let b: Client;
  let c: Client;
  let directChat: number;

  beforeAll(async () => {
    t = await startApp((builder) =>
      builder
        .overrideProvider(PushSender)
        .useValue(push)
        .overrideProvider(DeviceSender)
        .useValue(devices),
    );
    ana = await register(t.base, 'ana.notify');
    ben = await register(t.base, 'ben.notify');
    cy = await register(t.base, 'cy.notify');
    a = await open(ana);
    b = await open(ben);
    c = await open(cy);
    directChat = (await say(a, { toUserId: ben.id }, 'first')).chatId;
    await accept(b.socket, directChat);
    const cyFirst = await say(a, { toUserId: cy.id }, 'hi cy');
    await accept(c.socket, cyFirst.chatId);
    await settle();
  });
  afterAll(async () => {
    sockets.forEach((s) => s.socket.disconnect());
    await t.close();
  });
  beforeEach(() => {
    for (const client of [a, b, c]) {
      client.events.length = 0;
    }
    push.sent = [];
    devices.sent = [];
  });

  it('tells the recipient, with the sender and a preview, and never the sender', async () => {
    const sent = await say(a, { chatId: directChat }, 'Lunch at noon?');
    await settle();
    expect(notices(b)).toEqual([
      {
        userId: ben.id,
        chatId: directChat,
        messageId: sent.message.id,
        title: 'ana.notify',
        body: 'Lunch at noon?',
        sound: true,
      },
    ]);
    expect(notices(a)).toEqual([]);
  });

  it('notifies once for a retried send', async () => {
    const clientMessageId = randomUUID();
    const send = () =>
      ask(a.socket, 'message.send', {
        chatId: directChat,
        text: 'once',
        clientMessageId,
      });
    await send();
    await send();
    await settle();
    expect(notices(b)).toHaveLength(1);
  });

  it('says "New message" (no title or body) with previews off, and no sound with sounds off', async () => {
    const changed = await ask(b.socket, 'settings.update', {
      notifyPreviews: false,
      notifySounds: false,
    });
    expect(changed.settings).toMatchObject({
      notifyPreviews: false,
      notifySounds: false,
      readReceipts: true,
    });
    await say(a, { chatId: directChat }, 'secret plans');
    await settle();
    expect(notices(b)[0]).toMatchObject({
      title: null,
      body: null,
      sound: false,
    });
    await ask(b.socket, 'settings.update', {
      notifyPreviews: true,
      notifySounds: true,
    });
  });

  it('keeps muted and archived chats quiet, unless a reply to you breaks through', async () => {
    const mine = await say(b, { chatId: directChat }, 'my question');
    await ask(b.socket, 'chat.state', {
      chatIds: [directChat],
      mute: 'always',
    });
    await say(a, { chatId: directChat }, 'muted chatter');
    await say(a, { chatId: directChat }, 'an answer', {
      replyToMessageId: mine.message.id,
    });
    await settle();
    expect(notices(b).map((n) => n.body)).toEqual(['an answer']);

    b.events.length = 0;
    await ask(b.socket, 'settings.update', { mentionsBreakMute: false });
    await say(a, { chatId: directChat }, 'another answer', {
      replyToMessageId: mine.message.id,
    });
    await settle();
    expect(notices(b)).toEqual([]);
    await ask(b.socket, 'settings.update', { mentionsBreakMute: true });
    await ask(b.socket, 'chat.state', { chatIds: [directChat], mute: null });

    await ask(b.socket, 'chat.state', { chatIds: [directChat], archive: true });
    await say(a, { chatId: directChat }, 'archived chatter');
    await settle();
    expect(notices(b)).toEqual([]);
    await ask(b.socket, 'chat.state', {
      chatIds: [directChat],
      archive: false,
    });
  });

  it('stays quiet in do not disturb until it ends', async () => {
    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const changed = await ask(b.socket, 'settings.update', { dndUntil: until });
    expect(new Date(changed.settings.dndUntil).toISOString()).toBe(until);
    await say(a, { chatId: directChat }, 'during dnd');
    await settle();
    expect(notices(b)).toEqual([]);

    await ask(b.socket, 'settings.update', { dndUntil: null });
    await say(a, { chatId: directChat }, 'after dnd');
    await settle();
    expect(notices(b).map((n) => n.body)).toEqual(['after dnd']);
  });

  it('stays quiet in quiet hours, on the clock of the zone they were set in', async () => {
    const before = (await ask(b.socket, 'settings.get', {})).settings;
    expect(before).toMatchObject({
      quietHours: false,
      quietStart: '22:00',
      quietEnd: '07:00',
      quietZone: null,
    });
    const around = (hours: number, zone: string) => ({
      quietStart: clockIn(zone, hours - 1),
      quietEnd: clockIn(zone, hours + 1),
      quietZone: zone,
    });
    // Now, on a clock 14 hours ahead of UTC.
    const changed = await ask(b.socket, 'settings.update', {
      quietHours: true,
      ...around(0, 'Pacific/Kiritimati'),
    });
    expect(changed.settings).toMatchObject({
      quietHours: true,
      ...around(0, 'Pacific/Kiritimati'),
    });
    await say(a, { chatId: directChat }, 'during quiet hours');
    await settle();
    expect(notices(b)).toEqual([]);

    // The same times on another clock are over, or still to come.
    await ask(b.socket, 'settings.update', { quietZone: 'UTC' });
    await say(a, { chatId: directChat }, 'another zone');
    await ask(b.socket, 'settings.update', around(4, 'UTC'));
    await say(a, { chatId: directChat }, 'later today');
    await ask(b.socket, 'settings.update', {
      quietHours: false,
      ...around(0, 'UTC'),
    });
    await say(a, { chatId: directChat }, 'turned off');
    await settle();
    expect(notices(b).map((n) => n.body)).toEqual([
      'another zone',
      'later today',
      'turned off',
    ]);
  });

  it('refuses quiet hours it cannot keep', async () => {
    for (const change of [
      { quietHours: 'yes' },
      { quietStart: '25:00' },
      { quietEnd: null },
      { quietStart: '08:00', quietEnd: '08:00' },
      { quietZone: 'Mars/Olympus' },
      { quietZone: null },
    ]) {
      expect(await ask(b.socket, 'settings.update', change)).toMatchObject({
        ok: false,
      });
    }
    // On without ever saying which clock.
    expect(
      await ask(c.socket, 'settings.update', { quietHours: true }),
    ).toMatchObject({ ok: false, error: 'Quiet hours need your time zone.' });
  });

  it('refuses malformed settings', async () => {
    expect(
      await ask(b.socket, 'settings.update', { notifySounds: 'yes' }),
    ).toMatchObject({ ok: false });
    expect(
      await ask(b.socket, 'settings.update', { groupNotifyMode: 'some' }),
    ).toMatchObject({ ok: false });
    expect(
      await ask(b.socket, 'settings.update', { dndUntil: 'tomorrow-ish' }),
    ).toMatchObject({ ok: false });
  });

  it('titles group notices with the group, and honours "only mentions and replies"', async () => {
    const created = await ask(a.socket, 'group.create', {
      title: 'Lunch crew',
      memberIds: [ben.id, cy.id],
    });
    const groupId = created.chat.id;
    await settle();
    b.events.length = 0;
    c.events.length = 0;

    const first = await say(c, { chatId: groupId }, 'pizza?');
    await settle();
    expect(notices(b)).toMatchObject([
      { chatId: groupId, title: 'Lunch crew', body: 'cy.notify: pizza?' },
    ]);
    expect(notices(a)).toHaveLength(1);

    await ask(b.socket, 'settings.update', { groupNotifyMode: 'mentions' });
    b.events.length = 0;
    await say(a, { chatId: groupId }, 'sure');
    await settle();
    expect(notices(b)).toEqual([]);

    const own = await say(b, { chatId: groupId }, 'which place?');
    await say(c, { chatId: groupId }, 'the usual', {
      replyToMessageId: own.message.id,
    });
    await settle();
    expect(notices(b).map((n) => n.body)).toEqual(['cy.notify: the usual']);
    expect(first.message.id).toBeGreaterThan(0);
    await ask(b.socket, 'settings.update', { groupNotifyMode: 'all' });
  });

  describe('Web Push', () => {
    it('hands out the VAPID public key', async () => {
      const response = await api(t.base, ben.cookie, '/notifications/push-key');
      expect(await response.json()).toEqual({
        publicKey: 'test-vapid-public-key',
      });
    });

    it('pushes only to browsers without an open Huginn tab', async () => {
      // A second browser for Ben, signed in but with no tab open.
      const other = await signIn(t.base, 'bennotify@e2e.test');
      const put = await api(
        t.base,
        other.cookie,
        '/notifications/subscription',
        {
          method: 'PUT',
          body: JSON.stringify(subscription('ben-laptop')),
        },
      );
      expect(put.status).toBe(204);
      // Ben's open tab has a subscription too; it hears through the socket instead.
      await api(t.base, ben.cookie, '/notifications/subscription', {
        method: 'PUT',
        body: JSON.stringify(subscription('ben-phone')),
      });

      const sent = await say(a, { chatId: directChat }, 'are you there?');
      await settle();
      expect(push.sent).toEqual([
        {
          target: expect.objectContaining({
            endpoint: subscription('ben-laptop').endpoint,
          }),
          payload: {
            chatId: directChat,
            messageId: sent.message.id,
            title: 'ana.notify',
            body: 'are you there?',
            sound: true,
            unread: expect.any(Number),
          },
        },
      ]);
      expect(notices(b)).toHaveLength(1);

      // Signing that browser out removes its subscription with the session.
      await fetch(`${t.base}/api/auth/logout`, {
        method: 'POST',
        headers: { cookie: other.cookie },
      });
      push.sent = [];
      await say(a, { chatId: directChat }, 'gone?');
      await settle();
      expect(push.sent).toEqual([]);
    });

    it('carries the unread total for the app badge, without muted and archived chats', async () => {
      const other = await signIn(t.base, 'bennotify@e2e.test');
      await api(t.base, other.cookie, '/notifications/subscription', {
        method: 'PUT',
        body: JSON.stringify(subscription('ben-badge')),
      });
      const from = await say(c, { toUserId: ben.id }, 'from cy');
      await accept(b.socket, from.chatId);
      await ask(b.socket, 'chat.state', {
        chatIds: [directChat, from.chatId],
        unread: false,
      });
      push.sent = [];
      // Counted from the first push: Ben has unread messages elsewhere too.
      const totals = () =>
        push.sent.map(
          ({ payload }) => payload.unread - push.sent[0].payload.unread + 1,
        );

      await say(c, { chatId: from.chatId }, 'one');
      await settle();
      await say(a, { chatId: directChat }, 'two');
      await settle();
      expect(totals()).toEqual([1, 2]);

      await ask(b.socket, 'chat.state', {
        chatIds: [from.chatId],
        mute: 'always',
      });
      await say(a, { chatId: directChat }, 'three');
      await settle();
      await ask(b.socket, 'chat.state', {
        chatIds: [from.chatId],
        mute: null,
        archive: true,
      });
      await say(a, { chatId: directChat }, 'four');
      await settle();
      expect(totals()).toEqual([1, 2, 2, 3]);

      await ask(b.socket, 'chat.state', {
        chatIds: [directChat],
        unread: false,
      });
      await say(a, { chatId: directChat }, 'five');
      await settle();
      expect(totals().at(-1)).toBe(1);
      await fetch(`${t.base}/api/auth/logout`, {
        method: 'POST',
        headers: { cookie: other.cookie },
      });
    });

    it('forgets a subscription the push service says is gone', async () => {
      const other = await signIn(t.base, 'cynotify@e2e.test');
      await api(t.base, other.cookie, '/notifications/subscription', {
        method: 'PUT',
        body: JSON.stringify(subscription('cy-old')),
      });
      c.socket.disconnect();
      push.gone.add(subscription('cy-old').endpoint);
      const cyChat = (await say(a, { toUserId: cy.id }, 'one')).chatId;
      await settle();
      expect(push.sent).toHaveLength(1);
      push.sent = [];
      await say(a, { chatId: cyChat }, 'two');
      await settle();
      expect(push.sent).toEqual([]);
    });

    it('accepts only real push services, and only signed in', async () => {
      const bad = [
        { ...subscription('x'), endpoint: 'https://internal.example/hook' },
        {
          ...subscription('x'),
          endpoint: 'http://fcm.googleapis.com/fcm/send/x',
        },
        { ...subscription('x'), endpoint: 'https://fcm.googleapis.com:8443/x' },
        { ...subscription('x'), keys: { p256dh: 'not base64!', auth: 'x' } },
        { endpoint: subscription('x').endpoint },
      ];
      for (const body of bad) {
        const response = await api(
          t.base,
          ana.cookie,
          '/notifications/subscription',
          {
            method: 'PUT',
            body: JSON.stringify(body),
          },
        );
        expect(response.status).toBe(400);
      }
      const anonymous = await fetch(
        `${t.base}/api/notifications/subscription`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(subscription('x')),
        },
      );
      expect(anonymous.status).toBe(401);
    });

    it('removes a subscription on request', async () => {
      await api(t.base, ana.cookie, '/notifications/subscription', {
        method: 'PUT',
        body: JSON.stringify(subscription('ana-1')),
      });
      const removed = await api(
        t.base,
        ana.cookie,
        '/notifications/subscription',
        {
          method: 'DELETE',
          body: JSON.stringify({ endpoint: subscription('ana-1').endpoint }),
        },
      );
      expect(removed.status).toBe(204);
    });
  });

  describe('Android devices', () => {
    const put = (cookie: string, token: unknown, method = 'PUT') =>
      api(t.base, cookie, '/notifications/device', {
        method,
        body: JSON.stringify({ token }),
      });

    it('pushes to a phone whose app is closed, and stops at sign-out', async () => {
      const phone = await signIn(t.base, 'bennotify@e2e.test');
      expect((await put(phone.cookie, deviceToken('ben'))).status).toBe(204);
      // The tab Ben has open hears through its socket, not through a push.
      await put(ben.cookie, deviceToken('ben-open'));

      const sent = await say(a, { chatId: directChat }, 'on your phone?');
      await settle();
      expect(devices.sent).toEqual([
        {
          token: deviceToken('ben'),
          data: {
            chatId: `${directChat}`,
            messageId: `${sent.message.id}`,
            title: 'ana.notify',
            body: 'on your phone?',
            sound: 'true',
          },
        },
      ]);

      await ask(b.socket, 'settings.update', { notifyPreviews: false });
      devices.sent = [];
      await say(a, { chatId: directChat }, 'quietly');
      await settle();
      expect(Object.keys(devices.sent[0].data).sort()).toEqual([
        'chatId',
        'messageId',
        'sound',
      ]);
      await ask(b.socket, 'settings.update', { notifyPreviews: true });

      await ask(b.socket, 'chat.state', {
        chatIds: [directChat],
        mute: 'always',
      });
      devices.sent = [];
      await say(a, { chatId: directChat }, 'muted');
      await settle();
      expect(devices.sent).toEqual([]);
      await ask(b.socket, 'chat.state', { chatIds: [directChat], mute: null });

      await fetch(`${t.base}/api/auth/logout`, {
        method: 'POST',
        headers: { cookie: phone.cookie },
      });
      await say(a, { chatId: directChat }, 'signed out');
      await settle();
      expect(devices.sent).toEqual([]);
    });

    it('forgets a gone token, removes on request, and works with Web Push off', async () => {
      const phone = await signIn(t.base, 'ananotify@e2e.test');
      await put(phone.cookie, deviceToken('ana'));
      a.socket.disconnect();
      const vapid = vi.spyOn(push, 'publicKey', 'get').mockReturnValue(null);
      await say(b, { chatId: directChat }, 'one');
      await settle();
      expect(devices.sent).toHaveLength(1);

      devices.gone.add(deviceToken('ana'));
      await say(b, { chatId: directChat }, 'two');
      await settle();
      devices.sent = [];
      await say(b, { chatId: directChat }, 'three');
      await settle();
      expect(devices.sent).toEqual([]);

      await put(phone.cookie, deviceToken('ana2'));
      const removed = await put(phone.cookie, deviceToken('ana2'), 'DELETE');
      expect(removed.status).toBe(204);
      await say(b, { chatId: directChat }, 'four');
      await settle();
      expect(devices.sent).toEqual([]);
      vapid.mockRestore();
    });

    it('refuses something that is not a token', async () => {
      for (const token of [
        undefined,
        5,
        'short',
        'x'.repeat(5000),
        'has spaces in it here',
      ]) {
        expect((await put(cy.cookie, token)).status).toBe(400);
      }
    });
  });
});
