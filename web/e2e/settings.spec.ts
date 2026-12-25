import { Page, WebSocketRoute, expect, test } from '@playwright/test';
import { befriend, bubble, chatRow, join, openApp, openChatWith, openSettings, reload, sendTo } from './helpers';

/** Privacy, last seen and settings (product-spec.md §5.4 and §7), between real browsers. */

const DESKTOP = { viewport: { width: 1440, height: 900 }, hasTouch: false };
const status = (page: Page) => page.locator('.room-head .sub');
const choice = (page: Page, group: string, option: string) =>
  page.getByRole('group', { name: group }).getByRole('radio', { name: option });
/** A phone's tab bar only shows once the chat is closed. */
const leaveChat = async (page: Page) => {
  const back = page.getByRole('button', { name: 'Back to chats' });
  if (await back.isVisible()) {
    await back.click();
  }
};
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset['theme'] ?? 'system');

test('last seen shows once someone has really left, in the chat and on their profile', async ({ browser }) => {
  const me = await join(browser, 'lia');
  const friend = await join(browser, 'max', DESKTOP);
  await befriend(friend, me);
  await expect(status(me.page)).toHaveText(`@${friend.username} · online`);

  await friend.page.context().close();
  await expect(status(me.page)).toHaveText(new RegExp(`^@${friend.username} · last seen today at \\d\\d:\\d\\d$`));
  // Asked for again by a browser that wasn't there when they left.
  const fresh = await openApp(browser, me.username);
  await openChatWith(fresh, friend);
  await expect(status(fresh)).toHaveText(/last seen today at/);
  await fresh.getByRole('button', { name: `View profile of ${friend.username}` }).first().click();
  await expect(fresh.locator('.presence')).toHaveText(/^Last seen today at \d\d:\d\d$/);
});

test('an open chat follows someone leaving and coming back, and so does the list', async ({ browser }) => {
  const me = await join(browser, 'ida');
  const friend = await join(browser, 'jon', DESKTOP);
  await befriend(friend, me);
  await expect(status(me.page)).toHaveText(`@${friend.username} · online`);
  await friend.page.context().close();
  await expect(status(me.page)).toHaveText(/last seen today at/);

  await openApp(browser, friend.username, DESKTOP);
  await expect(status(me.page)).toHaveText(`@${friend.username} · online`);
  await leaveChat(me.page);
  await expect(chatRow(me.page, friend).locator('.avatar')).toHaveClass(/online/);
  // Reconnecting starts over with the server.
  await reload(me.page);
  await expect(chatRow(me.page, friend).locator('.avatar')).toHaveClass(/online/);
});

test('the People tab moves someone to Online now when they come, and back when they leave', async ({ browser }, info) => {
  test.skip(info.project.name !== 'phone', 'The desktop layout has no People tab.');
  const me = await join(browser, 'mia');
  const friend = await join(browser, 'ned', DESKTOP);
  await befriend(friend, me);
  await leaveChat(me.page);
  await me.page.getByRole('button', { name: 'People', exact: true }).click();
  const online = me.page.getByRole('list', { name: 'Online now' });
  await expect(online).toContainText(friend.username);
  await friend.page.context().close();
  await expect(online).toHaveCount(0);
  await openApp(browser, friend.username, DESKTOP);
  await expect(online).toContainText(friend.username);
});

test('blocking and unblocking takes your online status away and gives it back at once', async ({ browser }) => {
  const me = await join(browser, 'kai');
  const friend = await join(browser, 'leo', DESKTOP);
  await befriend(friend, me);
  await expect(status(friend.page)).toHaveText(`@${me.username} · online`);
  await me.page.getByRole('button', { name: `View profile of ${friend.username}` }).first().click();
  const profile = me.page.locator('app-profile-panel');
  await profile.getByRole('button', { name: /^Block/ }).click();
  await me.page.locator('app-block-dialog').getByRole('button', { name: /^Block/ }).click();
  await expect(status(friend.page)).toHaveText(`@${me.username}`);
  await profile.getByRole('button', { name: /^Unblock/ }).click();
  await expect(status(friend.page)).toHaveText(`@${me.username} · online`);
});

test('hiding last seen hides it both ways at once, and showing it brings it back', async ({ browser }) => {
  const me = await join(browser, 'nia');
  const friend = await join(browser, 'oli', DESKTOP);
  await befriend(friend, me);
  await expect(status(friend.page)).toHaveText(`@${me.username} · online`);

  await leaveChat(me.page);
  await openSettings(me.page, 'Privacy');
  await expect(choice(me.page, 'Last seen and online', 'Contacts')).toBeChecked();
  await choice(me.page, 'Last seen and online', 'Nobody').click();
  await expect(me.page.getByText('Saved')).toBeVisible();
  await expect(status(friend.page)).toHaveText(`@${me.username}`);

  const other = await openApp(browser, me.username);
  await openChatWith(other, friend);
  await expect(status(other)).toHaveText(`@${friend.username}`);

  await choice(me.page, 'Last seen and online', 'Everyone').click();
  await expect(status(friend.page)).toHaveText(`@${me.username} · online`);
  await expect(status(other)).toHaveText(`@${friend.username} · online`);
});

test('privacy choices last, and reach your other browsers', async ({ browser }) => {
  const me = await join(browser, 'pam');
  const other = await openApp(browser, me.username);
  await openSettings(me.page, 'Privacy');
  await openSettings(other, 'Privacy');
  await choice(me.page, 'Profile photo', 'Contacts').click();
  await choice(me.page, 'Who can add me to groups', 'Everyone').click();
  await me.page.getByRole('switch', { name: 'Read receipts' }).click();
  await expect(choice(other, 'Profile photo', 'Contacts')).toBeChecked();
  await expect(choice(other, 'Who can add me to groups', 'Everyone')).toBeChecked();
  await expect(other.getByRole('switch', { name: 'Read receipts' })).not.toBeChecked();

  await other.reload();
  await openSettings(other, 'Privacy');
  await expect(choice(other, 'Profile photo', 'Contacts')).toBeChecked();
});

test('a change made offline is refused and the control goes back', async ({ browser }) => {
  const me = await join(browser, 'quin');
  // Going offline doesn't close a WebSocket that's already open, so this test closes it.
  const sockets: WebSocketRoute[] = [];
  await me.page.routeWebSocket('**/socket.io/**', (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await me.page.reload();
  await openSettings(me.page, 'Privacy');
  await expect(choice(me.page, 'Profile photo', 'Everyone')).toBeChecked();
  await expect.poll(() => sockets.length).toBe(1);
  await me.page.context().setOffline(true);
  await sockets[0].close();
  await expect(me.page.getByText('You can change settings when the connection is back.')).toBeVisible();
  await choice(me.page, 'Profile photo', 'Nobody').click();
  await expect(me.page.getByText("You're offline. Try again when the connection is back.")).toBeVisible();
  await expect(choice(me.page, 'Profile photo', 'Everyone')).toBeChecked();
});

test('the theme follows the account, survives a reload without a flash, and leaves on sign out', async ({ browser }) => {
  const me = await join(browser, 'ria');
  const other = await openApp(browser, me.username);
  await openSettings(me.page, 'Appearance');
  await choice(me.page, 'Theme', 'Dark').click();
  await expect.poll(() => theme(other)).toBe('dark');
  await expect(me.page.locator('.settings')).toHaveCSS('background-color', 'rgb(18, 27, 45)');

  // Set before the app itself has loaded.
  await me.page.route('**/main*.js', (route) => route.abort());
  await me.page.reload();
  expect(await theme(me.page)).toBe('dark');
  await me.page.unroute('**/main*.js');
  await me.page.reload();

  await openSettings(me.page, 'Account');
  await me.page.locator('app-account-settings').getByRole('button', { name: 'Sign out' }).click();
  await expect(me.page).toHaveURL(/login/);
  expect(await theme(me.page)).toBe('system');
});

test('Enter to send off: Enter starts a line and Ctrl+Enter sends', async ({ browser }) => {
  const me = await join(browser, 'sia');
  const friend = await join(browser, 'ted', DESKTOP);
  await openSettings(me.page, 'Chats');
  await me.page.getByRole('switch', { name: 'Enter to send' }).click();
  await expect(me.page.getByRole('switch', { name: 'Enter to send' })).not.toBeChecked();
  await me.page.reload();
  await openChatWith(me.page, friend);
  const composer = me.page.getByLabel(`Message ${friend.username}`);
  await composer.pressSequentially('one');
  await composer.press('Enter');
  await composer.pressSequentially('two');
  await expect(composer).toHaveValue('one\ntwo');
  await composer.press('Control+Enter');
  await expect(bubble(me.page, 'two')).toBeVisible();
  await expect(composer).toHaveValue('');
});

test('text size changes messages and the composer, everywhere, and survives a reload', async ({ browser }) => {
  const me = await join(browser, 'tia');
  const friend = await join(browser, 'ugo', DESKTOP);
  await sendTo(me, friend, 'how big is this');
  const other = await openApp(browser, me.username);
  await openChatWith(other, friend);
  const size = (px: string) => expect(bubble(other, 'how big is this').locator('.text')).toHaveCSS('font-size', px);
  await size('15px');

  await openSettings(me.page, 'Chats');
  await expect(choice(me.page, 'Text size', 'Default')).toBeChecked();
  await choice(me.page, 'Text size', 'Large').click();
  await expect(me.page.getByText('Saved')).toBeVisible();
  await size('18px');
  await expect(other.getByLabel(`Message ${friend.username}`)).toHaveCSS('font-size', '18px');
  await choice(me.page, 'Text size', 'Small').click();
  await size('13px');

  // Set before the app itself has loaded.
  await me.page.route('**/main*.js', (route) => route.abort());
  await me.page.reload();
  expect(await me.page.evaluate(() => document.documentElement.dataset['textSize'])).toBe('small');
});

test('devices: sign one out, then all the others', async ({ browser }) => {
  const me = await join(browser, 'uma');
  const second = await openApp(browser, me.username);
  const third = await openApp(browser, me.username);
  await openSettings(me.page, 'Devices');
  const rows = me.page.locator('app-device-settings li');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('This device');
  await expect(rows.first().getByRole('button')).toHaveCount(0);

  // The most recent sign-in is first among the others.
  await rows.nth(1).getByRole('button', { name: /^Sign out / }).click();
  await expect(rows).toHaveCount(2);
  await expect(third).toHaveURL(/login/);
  await expect(second).toHaveURL(/dashboard/);

  await me.page.getByRole('button', { name: 'Sign out all other devices…' }).click();
  const dialog = me.page.getByRole('dialog', { name: 'Sign out all other devices?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  await expect(me.page.getByText("You aren't signed in anywhere else.")).toBeVisible();
  await expect(second).toHaveURL(/login/);
});

test('settings work with the keyboard, and on a phone each section is a screen', async ({ browser }, info) => {
  const me = await join(browser, 'val');
  const { page } = me;
  if (info.project.name === 'phone') {
    await openSettings(page, 'Appearance');
    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeFocused();
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Appearance' })).toBeFocused();
    await page.goBack();
    await expect(page.locator('app-settings')).toHaveCount(0);
    return;
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Appearance' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  while (!(await choice(page, 'Theme', 'System').evaluate((el) => el === document.activeElement))) {
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => theme(page)).toBe('light');
  await expect(choice(page, 'Theme', 'Light')).toBeFocused();
});

test('keyboard shortcuts: search, next and previous chat, and mute', async ({ browser }, info) => {
  test.skip(info.project.name === 'phone', 'Shortcuts are for the desktop layout.');
  const me = await join(browser, 'wes');
  const first = await join(browser, 'xia', DESKTOP);
  const second = await join(browser, 'yan', DESKTOP);
  await sendTo(me, first, 'to xia');
  await sendTo(me, second, 'to yan');

  await me.page.keyboard.press('Alt+ArrowDown');
  await expect(me.page.getByLabel(`Message ${first.username}`)).toBeVisible();
  await me.page.keyboard.press('Alt+ArrowUp');
  await expect(me.page.getByLabel(`Message ${second.username}`)).toBeVisible();
  // Alt+↑ is not ↑: it moves, and doesn't start editing.
  await expect(me.page.getByText('Editing message')).toHaveCount(0);

  await me.page.keyboard.press('Control+Shift+M');
  await expect(me.page.getByText('Chat muted.')).toBeVisible();
  await expect(chatRow(me.page, second)).toHaveAccessibleName(/muted/);
  await me.page.keyboard.press('Control+k');
  await expect(me.page.getByRole('combobox', { name: 'Search people and chats' })).toBeFocused();
});
