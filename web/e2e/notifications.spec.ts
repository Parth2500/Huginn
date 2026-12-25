import { Page, expect, test } from '@playwright/test';
import { DESKTOP, Person, chatRow, befriend, join, openApp, openSettings, register, reload, say, sendTo } from './helpers';

/**
 * Notifications (product-spec.md §6). Headless browsers can't show them or hide a tab, so these
 * tests fake the permission and the hidden tab, and read what the page hands to its service
 * worker; what the worker does with it is covered by sw.test.mjs.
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
  await button(me.page, 'Select chats').click();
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
