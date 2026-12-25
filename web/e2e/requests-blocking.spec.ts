import { Page, expect, test } from '@playwright/test';
import { DESKTOP, bubble, chatRow, join, openApp, openChatWith, openSettings, requestsRow, say, sendTo } from './helpers';

/** Message requests and blocking (product-spec.md §2.3 and §5.2), between real browsers. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: /\?$/ });

test('a stranger’s first message waits in Message requests, in a synced and a fresh browser', async ({ browser }) => {
  const me = await join(browser, 'ana');
  const stranger = await join(browser, 'sam', DESKTOP);
  const friend = await join(browser, 'gus', DESKTOP);
  await sendTo(me, friend, 'hello gus');
  await me.page.reload();

  await sendTo(stranger, me, 'we have not met');
  const fresh = await openApp(browser, me.username);
  for (const page of [me.page, fresh]) {
    await expect(requestsRow(page)).toHaveAccessibleName('Message requests, 1, new');
    await expect(chatRow(page, friend)).toBeVisible();
    await expect(chatRow(page, stranger)).toHaveCount(0);
    await expect(page).toHaveTitle('Huginn');
  }

  // What they wrote stays hidden until asked for, and looking tells them nothing.
  await requestsRow(fresh).click();
  await expect(fresh.getByText('we have not met')).toHaveCount(0);
  await button(fresh, 'Show message').click();
  await expect(fresh.getByText('we have not met')).toBeVisible();
  await button(fresh, new RegExp(`^Open the request from ${stranger.username}`)).click();
  await expect(bubble(fresh, 'we have not met')).toBeVisible();
  await expect(fresh.getByLabel(`Message ${stranger.username}`)).toHaveCount(0);
  await expect(stranger.page.locator('.msg .state')).toHaveAttribute('title', 'Delivered');

  // Seen: the dot goes, and stays gone after a reload.
  await fresh.reload();
  await expect(requestsRow(fresh)).toHaveAccessibleName('Message requests, 1');
});

test('accepting from the chat moves it to the main list and starts ticks, on every device', async ({ browser }) => {
  const me = await join(browser, 'bo');
  const stranger = await join(browser, 'amy', DESKTOP);
  await sendTo(stranger, me, 'hello bo');
  const other = await openApp(browser, me.username);
  await expect(requestsRow(other)).toBeVisible();

  await requestsRow(me.page).click();
  await button(me.page, new RegExp('^Open the request from')).click();
  await me.page.locator('app-chat-room').getByRole('button', { name: 'Accept' }).click();
  await expect(me.page.getByLabel(`Message ${stranger.username}`)).toBeFocused();
  await expect(stranger.page.locator('.msg .state')).toHaveAttribute('title', 'Read');

  await expect(chatRow(other, stranger)).toBeVisible();
  await expect(requestsRow(other)).toHaveCount(0);

  // Typing reaches a chat that was opened as a request.
  await stranger.page.getByLabel(`Message ${me.username}`).pressSequentially('typing');
  await expect(me.page.locator('.sub.typing')).toBeVisible();
});

test('accepting from the folder opens the chat', async ({ browser }) => {
  const me = await join(browser, 'di');
  const stranger = await join(browser, 'cy', DESKTOP);
  await sendTo(stranger, me, 'hello di');
  await requestsRow(me.page).click();
  await button(me.page, 'Accept').click();
  await expect(me.page.getByLabel(`Message ${stranger.username}`)).toBeVisible();
  await expect(chatRow(me.page, stranger)).toHaveCount(1);
});

const waitingNote = (page: Page, name: string) =>
  page.getByText(`${name} hasn't accepted your message request yet.`);

test('the sender is told their request waits, on every device, until it is accepted', async ({ browser }) => {
  const sender = await join(browser, 'sol');
  const me = await join(browser, 'mia', DESKTOP);
  await openChatWith(sender.page, me);
  await expect(waitingNote(sender.page, me.username)).toHaveCount(0);
  await say(sender.page, me.username, 'hello mia');
  await expect(waitingNote(sender.page, me.username)).toBeVisible();
  // They can keep writing.
  await say(sender.page, me.username, 'one more thing');
  const other = await openApp(browser, sender.username);
  await openChatWith(other, me);
  await expect(waitingNote(other, me.username)).toBeVisible();

  await requestsRow(me.page).click();
  await button(me.page, 'Accept').click();
  await expect(me.page.getByLabel(`Message ${sender.username}`)).toBeVisible();
  await expect(waitingNote(me.page, sender.username)).toHaveCount(0);
  await expect(waitingNote(sender.page, me.username)).toHaveCount(0);
  await expect(waitingNote(other, me.username)).toHaveCount(0);
});

test('with message requests off, a stranger goes straight to the chat list', async ({ browser }) => {
  const me = await join(browser, 'noa');
  const stranger = await join(browser, 'pax', DESKTOP);
  await openSettings(me.page, 'Privacy');
  const toggle = me.page.getByRole('switch', { name: 'Message requests' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(me.page.getByText('Saved')).toBeVisible();

  await sendTo(stranger, me, 'hello noa');
  await expect(waitingNote(stranger.page, me.username)).toHaveCount(0);
  await expect(stranger.page.locator('.room-head .sub')).toContainText('online');
  const fresh = await openApp(browser, me.username);
  await expect(chatRow(fresh, stranger)).toBeVisible();
  await expect(requestsRow(fresh)).toHaveCount(0);
});

test('a deleted request goes quietly, and a new message brings it back closed', async ({ browser }) => {
  const me = await join(browser, 'eve');
  const stranger = await join(browser, 'dex', DESKTOP);
  await sendTo(stranger, me, 'first try');
  await requestsRow(me.page).click();
  await button(me.page, new RegExp('^Open the request from')).click();
  const room = me.page.locator('app-chat-room');
  await room.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog(me.page)).toBeVisible();
  await me.page.keyboard.press('Escape');
  await expect(dialog(me.page)).toHaveCount(0);
  await expect(room.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await room.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog(me.page).getByRole('button', { name: 'Delete request' }).click();
  await expect(room).toHaveCount(0);
  await expect(me.page.getByText('No message requests')).toBeVisible();
  await expect(stranger.page.locator('.msg .state')).toHaveAttribute('title', 'Delivered');

  await stranger.page.getByLabel(`Message ${me.username}`).fill('second try');
  await stranger.page.keyboard.press('Enter');
  await button(me.page, 'Show message').click();
  await expect(me.page.getByText('second try')).toBeVisible();
  await expect(room).toHaveCount(0);
});

test('someone whose request you deleted can still be messaged, which accepts them', async ({ browser }) => {
  const me = await join(browser, 'ivy');
  const stranger = await join(browser, 'joe', DESKTOP);
  await sendTo(stranger, me, 'hello ivy');
  await requestsRow(me.page).click();
  await button(me.page, 'Delete').click();
  await dialog(me.page).getByRole('button', { name: 'Delete request' }).click();
  await expect(me.page.getByText('No message requests')).toBeVisible();
  await button(me.page, 'Back to chats').click();
  await sendTo(me, stranger, 'changed my mind');
  await expect(chatRow(me.page, stranger)).toHaveCount(1);
  await expect(bubble(stranger.page, 'changed my mind')).toBeVisible();
});

test('blocking a request removes it, and Blocked people can undo the block', async ({ browser }) => {
  const me = await join(browser, 'fay');
  const troll = await join(browser, 'tor', DESKTOP);
  await sendTo(troll, me, 'psst');
  await requestsRow(me.page).click();
  await button(me.page, 'Block').click();
  await dialog(me.page).getByRole('button', { name: 'Block' }).click();
  await expect(me.page.getByText('No message requests')).toBeVisible();

  await troll.page.getByLabel(`Message ${me.username}`).fill('still here');
  await troll.page.keyboard.press('Enter');
  await expect(troll.page.locator('.msg .state').last()).toHaveAttribute('title', 'Sent');
  await me.page.reload();
  // With no chats and no requests left, the start guide is what loads.
  await expect(me.page.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();
  await expect(requestsRow(me.page)).toHaveCount(0);

  await openSettings(me.page, 'Privacy');
  await button(me.page, `Unblock @${troll.username}`).click();
  await expect(me.page.getByText("You haven't blocked anyone.")).toBeVisible();
});

test('blocking from a profile closes the composer, holds messages back, and Unblock reopens it', async ({ browser }) => {
  const me = await join(browser, 'bea');
  const pest = await join(browser, 'pete', DESKTOP);
  await sendTo(me, pest, 'hi pete');
  await requestsRow(pest.page).click();
  await button(pest.page, 'Accept').click();
  await expect(me.page.locator('.room-head .sub')).toContainText('online');

  await button(me.page, `View profile of ${pest.username}`).first().click();
  await button(me.page, new RegExp(`^Block @${pest.username}`)).click();
  await dialog(me.page).getByRole('button', { name: 'Block' }).click();
  await expect(me.page.locator('.presence')).toHaveText('Blocked');
  await button(me.page, 'Close profile').click();
  await expect(me.page.getByText(`You blocked ${pest.username}.`)).toBeVisible();
  await expect(me.page.locator('.room-head .sub')).toHaveText('Blocked');
  await expect(me.page.getByLabel(`Message ${pest.username}`)).toHaveCount(0);

  await pest.page.getByLabel(`Message ${me.username}`).fill('let me in');
  await pest.page.keyboard.press('Enter');
  await expect(pest.page.locator('.msg.own .state').last()).toHaveAttribute('title', 'Sent');
  await expect(bubble(me.page, 'let me in')).toHaveCount(0);

  await button(me.page, 'Unblock').click();
  await expect(me.page.getByLabel(`Message ${pest.username}`)).toBeFocused();
  await expect(me.page.locator('.room-head .sub')).toContainText('online');
  await pest.page.getByLabel(`Message ${me.username}`).fill('thank you');
  await pest.page.keyboard.press('Enter');
  await expect(bubble(me.page, 'thank you')).toBeVisible();
  await expect(bubble(me.page, 'let me in')).toHaveCount(0);
});

test('the chat menu blocks and unblocks with the keyboard alone', async ({ browser }, info) => {
  test.skip(info.project.name === 'phone', 'Phones reach the same menu from the selection bar.');
  const me = await join(browser, 'kit');
  const pest = await join(browser, 'lou', DESKTOP);
  await sendTo(me, pest, 'hi lou');
  const row = chatRow(me.page, pest);
  await row.focus();
  await me.page.keyboard.press('Shift+F10');
  const item = me.page.getByRole('menuitem', { name: `Block @${pest.username}…` });
  await expect(item).toBeVisible();
  while (!(await item.evaluate((el) => el === document.activeElement))) {
    await me.page.keyboard.press('ArrowDown');
  }
  await me.page.keyboard.press('Enter');
  await expect(dialog(me.page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await me.page.keyboard.press('Tab');
  await me.page.keyboard.press('Enter');
  await expect(me.page.getByText(`You blocked ${pest.username}.`)).toBeVisible();
  await expect(row).toBeFocused();

  await row.click({ button: 'right' });
  await me.page.getByRole('menuitem', { name: `Unblock @${pest.username}` }).click();
  await openChatWith(me.page, pest);
  await expect(me.page.getByLabel(`Message ${pest.username}`)).toBeVisible();
});
