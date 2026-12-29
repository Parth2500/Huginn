import { Page, expect, test } from '@playwright/test';
import { DESKTOP, Person, chatRow, befriend, chooseMore, join, openApp, openSettings, register, reload, say, sendTo } from './helpers';

/**
 * Notifications (product-spec.md §6). Headless browsers can't hide a tab, so most of these tests
 * fake the permission and the hidden tab, and read what the page hands to its service worker; what
 * the worker does with it is covered by sw.test.mjs. The last ones use the real worker and count
 * real sounds.
 */

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const banner = (page: Page) => page.getByText('Get notified about new messages.');

/** Opens the app for someone whose browser answers the permission prompt with `answer`. */
async function openWithPermission(person: Person, permission: string, answer = permission) {
  await person.page.addInitScript(
    ([before, after]) => {
      const key = 'e2e.permission';
      Object.defineProperty(Notification, 'permission', { get: () => localStorage.getItem(key) ?? before });
      Notification.requestPermission = async () => {
        localStorage.setItem(key, after);
        return after as NotificationPermission;
      };
      const handed: unknown[] = [];
      Object.assign(window, { handed });
      ServiceWorker.prototype.postMessage = (message: unknown) => void handed.push(message);
    },
    [permission, answer],
  );
  await reload(person.page);
}

/** The notifications the hidden page asked its service worker to show. */
const handed = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { handed: { notice: { title: string; body: string } }[] }).handed.map(({ notice }) => notice),
  );

const hide = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

test('the banner offers notifications once there is a chat, and Not now puts it away', async ({ browser }) => {
  const me = await join(browser, 'ula');
  const friend = await register(browser, 'vera');
  await openWithPermission(me, 'default', 'granted');
  await expect(me.page.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();
  await expect(banner(me.page)).toHaveCount(0);
  await sendTo(me, friend, 'hi');
  await reload(me.page);
  await expect(banner(me.page)).toBeVisible();
  await button(me.page, 'Not now').click();
  await expect(banner(me.page)).toHaveCount(0);
  await reload(me.page);
  await expect(chatRow(me.page, friend)).toBeVisible();
  await expect(banner(me.page)).toHaveCount(0);

  // Settings still offers them.
  await openSettings(me.page, 'Notifications');
  const device = me.page.getByRole('switch', { name: 'System notifications' });
  await expect(device).not.toBeChecked();
  await device.click();
  await expect(device).toBeChecked();
});

test('saying no to the browser explains how to change that', async ({ browser }) => {
  const me = await join(browser, 'wim');
  await sendTo(me, await register(browser, 'xia'), 'hi');
  await openWithPermission(me, 'default', 'denied');
  await button(me.page, 'Turn on').click();
  await expect(me.page.getByText('Notifications are blocked.', { exact: false })).toBeVisible();
  await button(me.page, 'Close').click();
  await openSettings(me.page, 'Notifications');
  await expect(me.page.getByRole('switch', { name: 'System notifications' })).toBeDisabled();
});

test('a hidden tab notifies, with or without a preview, but not for a muted chat', async ({ browser }) => {
  const me = await join(browser, 'yul');
  const friend = await join(browser, 'zoe', DESKTOP);
  const muted = await join(browser, 'abby', DESKTOP);
  await befriend(friend, me);
  await befriend(muted, me);
  await openWithPermission(me, 'granted');
  await chooseMore(me.page, 'Select chats');
  await chatRow(me.page, muted).click();
  await button(me.page, 'Mute').click();
  await me.page.getByRole('menu', { name: 'Mute for' }).getByRole('menuitem').last().click();
  await expect(chatRow(me.page, muted)).toHaveAccessibleName(`${muted.username}, muted`);

  await hide(me.page);
  await say(muted.page, me.username, 'psst');
  await say(friend.page, me.username, 'lunch?');
  await expect.poll(() => handed(me.page)).toEqual([expect.objectContaining({ title: friend.username, body: 'lunch?' })]);

  // Another device turns previews off, for this one too.
  const other = await openApp(browser, me.username, DESKTOP);
  await openSettings(other, 'Notifications');
  const previews = other.getByRole('switch', { name: 'Show previews' });
  await previews.click();
  await expect(previews).not.toBeChecked();
  await other.context().close();
  await say(friend.page, me.username, 'or dinner?');
  await expect.poll(async () => (await handed(me.page)).length).toBe(2);
  expect(JSON.stringify((await handed(me.page))[1])).not.toContain('dinner');
});

test('do not disturb silences everything until it is turned off', async ({ browser }) => {
  const me = await join(browser, 'bram');
  const friend = await join(browser, 'cleo', DESKTOP);
  await befriend(friend, me);
  await openWithPermission(me, 'granted');
  await openSettings(me.page, 'Notifications');
  const dnd = me.page.getByLabel('Do not disturb');
  await dnd.selectOption('For 1 hour');
  await expect(me.page.locator('.detail', { hasText: /^Until / })).toBeVisible();
  await hide(me.page);
  await say(friend.page, me.username, 'quiet one');
  await expect(me.page).toHaveTitle('(1) Huginn');

  await dnd.selectOption('Turn off');
  await expect(me.page.locator('.detail', { hasText: /^Until / })).toHaveCount(0);
  await say(friend.page, me.username, 'loud one');
  await expect.poll(() => handed(me.page)).toEqual([expect.objectContaining({ body: 'loud one' })]);
});

/** What a clock in `zone` shows some hours from now, as "HH:MM". */
const clockIn = (zone: string, hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' });

test('quiet hours silence every day between two times, on the clock they were set in', async ({ browser }) => {
  const me = await join(browser, 'nils', { timezoneId: 'Asia/Kolkata' });
  const friend = await join(browser, 'odin', DESKTOP);
  await befriend(friend, me);
  await openWithPermission(me, 'granted');
  await openSettings(me.page, 'Notifications');
  const quiet = me.page.getByRole('switch', { name: 'Quiet hours' });
  const from = me.page.getByLabel('From', { exact: true });
  const to = me.page.getByLabel('To', { exact: true });
  await expect(quiet).not.toBeChecked();
  await expect(from).toHaveCount(0);
  await quiet.click();
  await expect(quiet).toBeChecked();
  await expect(from).toHaveValue('22:00');
  await expect(to).toHaveValue('07:00');
  await expect(me.page.getByText('These times are in')).toHaveCount(0);

  // Leaving a field saves it, so does a pause in it; the same time twice is refused and put back.
  // At some minutes of the day an hour from now is 22:00 or 07:00, which wouldn't be a change to save.
  const [start, end] = [1, 2]
    .map((hours) => [clockIn('Asia/Kolkata', -hours), clockIn('Asia/Kolkata', hours)])
    .find((times) => !times.includes('22:00') && !times.includes('07:00'))!;
  await from.fill(start);
  await from.blur();
  await expect(me.page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await to.fill(start);
  await to.blur();
  await expect(me.page.getByText('Quiet hours need different start and end times.')).toBeVisible();
  await expect(to).not.toHaveValue(start);
  await to.fill(end);
  await expect(me.page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await hide(me.page);
  await say(friend.page, me.username, 'quiet one');
  await expect(me.page).toHaveTitle('(1) Huginn');
  expect(await handed(me.page)).toEqual([]);

  // A device on another clock says whose times these are, and can take them over.
  const abroad = await openApp(browser, me.username, { ...DESKTOP, timezoneId: 'Pacific/Honolulu' });
  await openSettings(abroad, 'Notifications');
  await expect(abroad.getByLabel('From', { exact: true })).toHaveValue(start);
  await expect(abroad.getByText('These times are in India Standard Time')).toBeVisible();
  await abroad.getByRole('button', { name: "Use this device's zone" }).click();
  await expect(abroad.getByText('These times are in')).toHaveCount(0);
  await expect(abroad.getByLabel('From', { exact: true })).toBeFocused();
  await expect(me.page.getByText('These times are in Hawaii-Aleutian')).toBeVisible();
  await abroad.context().close();

  // It isn't that time in Honolulu.
  await say(friend.page, me.username, 'loud one');
  await expect.poll(() => handed(me.page)).toEqual([expect.objectContaining({ body: 'loud one' })]);
  await quiet.click();
  await expect(quiet).not.toBeChecked();
  await expect(from).toHaveCount(0);
});

test('a push with every tab closed shows a notification', async ({ playwright }) => {
  // The headless shell the other tests run in refuses every notification; full Chromium shows them.
  const browser = await playwright.chromium.launch({ channel: 'chromium' });
  const me = await join(browser, 'dora');
  const context = me.page.context();
  await context.grantPermissions(['notifications']);
  await reload(me.page);
  await me.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

  // Chromium's own "deliver a push" stands in for the push service, from a page outside Huginn.
  const outside = await context.newPage();
  const cdp = await context.newCDPSession(outside);
  const registered = new Promise<string>((found) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const huginn = registrations.find((r) => r.scopeURL === 'http://localhost:4200/' && !r.isDeleted);
      if (huginn) {
        found(huginn.registrationId);
      }
    }),
  );
  await cdp.send('ServiceWorker.enable');
  const registrationId = await registered;
  await me.page.close();
  const push = (messageId: number, body: string) =>
    cdp.send('ServiceWorker.deliverPushMessage', {
      origin: 'http://localhost:4200',
      registrationId,
      data: JSON.stringify({ chatId: 7, messageId, title: 'Sam', body, sound: true, unread: messageId }),
    });
  await push(1, 'are you there?');

  // An image of Huginn's: it can ask the worker what's on screen, without being the app.
  await outside.goto('/icon-192.png');
  const shown = () =>
    outside.evaluate(async () =>
      (await (await navigator.serviceWorker.getRegistration())!.getNotifications()).map(({ title, body, tag }) => ({ title, body, tag })),
    );
  await expect.poll(shown).toEqual([{ title: 'Sam', body: 'are you there?', tag: 'chat-7' }]);
  await push(2, 'hello?');
  await expect.poll(shown).toEqual([{ title: 'Sam', body: '2 new messages', tag: 'chat-7' }]);
  await browser.close();
});

test('one sound per message, except in the chat you are reading or with sounds off', async ({ browser }) => {
  const me = await join(browser, 'emil');
  const friend = await join(browser, 'faye', DESKTOP);
  await befriend(friend, me);
  const context = me.page.context();
  await context.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    Object.assign(window, { beeps: 0 });
    OscillatorNode.prototype.start = function (...args) {
      (window as unknown as { beeps: number }).beeps++;
      return start.apply(this, args);
    };
  });
  await reload(me.page);
  const second = await context.newPage();
  await second.goto('/private/dashboard');
  await expect(chatRow(second, friend)).toBeVisible();
  // A page stays silent until it has been clicked.
  await second.locator('.side-head').click();
  await me.page.locator('.side-head').click();
  const beeps = async () => {
    const counts = await Promise.all(
      [me.page, second].map((page) => page.evaluate(() => (window as unknown as { beeps: number }).beeps)),
    );
    return counts[0] + counts[1];
  };
  await say(friend.page, me.username, 'ding');
  await expect.poll(beeps).toBe(1);

  await second.close();
  const heard = async () => me.page.evaluate(() => (window as unknown as { beeps: number }).beeps);
  const before = await heard();
  await chatRow(me.page, friend).click();
  await say(friend.page, me.username, 'you can see this');
  await expect(me.page.locator('.bubble', { hasText: 'you can see this' })).toBeVisible();
  await openSettings(me.page, 'Notifications');
  const sounds = me.page.getByRole('switch', { name: 'Sounds' });
  await sounds.click();
  await expect(sounds).not.toBeChecked();
  await say(friend.page, me.username, 'hush');
  await expect(me.page).toHaveTitle('(1) Huginn');
  expect(await heard()).toBe(before);
  await sounds.click();
  await expect(sounds).toBeChecked();
  await say(friend.page, me.username, 'dong');
  await expect.poll(heard).toBe(before + 1);
});
