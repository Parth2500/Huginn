import { Page, expect, test } from '@playwright/test';
import {
  DESKTOP,
  backToList,
  bubble,
  chatRow,
  composer,
  befriend,
  join,
  openApp,
  openChatWith,
  openSettings,
  reload,
  say,
  sent,
} from './helpers';

/** Sending, ticks, the unread divider, drafts and formatting (product-spec.md §3), between real browsers. */

/** Drafts are written to the device 400 ms after the last change. */
const draftsSaved = (page: Page) => page.waitForTimeout(600);
const tick = (page: Page, text: string) => page.locator('.msg', { hasText: text }).locator('.state');

test('messages go both ways, and ticks follow them from sent to read', async ({ browser }) => {
  const me = await join(browser, 'ada');
  const friend = await join(browser, 'ben', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'good to see you');
  await expect(bubble(me.page, 'good to see you')).toBeVisible();
  await expect(tick(friend.page, 'good to see you')).toHaveAttribute('title', 'Read');

  // Nobody at the other end, then a browser that has it, then one that shows it.
  await friend.page.context().close();
  await say(me.page, friend.username, 'are you there?');
  await expect(tick(me.page, 'are you there?')).toHaveAttribute('title', 'Sent');
  friend.page = await openApp(browser, friend.username, DESKTOP);
  await expect(tick(me.page, 'are you there?')).toHaveAttribute('title', 'Delivered');
  await chatRow(friend.page, me).click();
  await expect(bubble(friend.page, 'are you there?')).toBeVisible();
  await expect(tick(me.page, 'are you there?')).toHaveAttribute('title', 'Read');
});

test('read receipts turned off hide reads in both directions', async ({ browser }) => {
  const me = await join(browser, 'cal');
  const friend = await join(browser, 'dot', DESKTOP);
  await befriend(me, friend);
  await openSettings(me.page, 'Privacy');
  const receipts = me.page.getByRole('switch', { name: 'Read receipts' });
  await expect(receipts).toBeChecked();
  await receipts.click();
  await expect(receipts).not.toBeChecked();
  await me.page.goto('/private/dashboard');
  await openChatWith(me.page, friend);

  await say(friend.page, me.username, 'did you read this?');
  await expect(bubble(me.page, 'did you read this?')).toBeVisible();
  await say(me.page, friend.username, 'who knows');
  await expect(bubble(friend.page, 'who knows')).toBeVisible();
  // My answer arrived after I read theirs, so a read tick would have come by now.
  await expect(tick(friend.page, 'did you read this?')).toHaveAttribute('title', 'Delivered');
  await expect(tick(me.page, 'who knows')).toHaveAttribute('title', 'Delivered');
});

test('unread messages are counted, and the chat opens at the divider above them', async ({ browser }) => {
  const me = await join(browser, 'eli');
  const friend = await join(browser, 'flo', DESKTOP);
  await befriend(friend, me);
  await reload(me.page);
  for (const text of ['first news', 'second news', 'third news']) {
    await say(friend.page, me.username, text);
  }
  const row = chatRow(me.page, friend);
  await expect(row).toHaveAccessibleName(`${friend.username}, 3 unread`);
  await expect(me.page).toHaveTitle('(3) Huginn');

  await row.click();
  const divider = me.page.getByRole('separator', { name: '3 unread messages' });
  await expect(divider).toBeInViewport();
  const above = (await bubble(me.page, 'hello').boundingBox())!.y;
  const line = (await divider.boundingBox())!.y;
  const below = (await bubble(me.page, 'first news').boundingBox())!.y;
  expect(above).toBeLessThan(line);
  expect(line).toBeLessThan(below);
  await expect(me.page).toHaveTitle('Huginn');

  await reload(me.page);
  await expect(row).toHaveAccessibleName(friend.username);
});

test('a draft waits in its chat, through a reload, until it is sent', async ({ browser }) => {
  const me = await join(browser, 'gil');
  const friend = await join(browser, 'hal', DESKTOP);
  const other = await join(browser, 'ira', DESKTOP);
  await befriend(me, other);
  await befriend(me, friend);
  await composer(me.page, friend).pressSequentially('half a thought');
  await backToList(me.page);
  await chatRow(me.page, other).click();
  await expect(composer(me.page, other)).toHaveValue('');
  await backToList(me.page);
  await expect(chatRow(me.page, friend)).toContainText('Draft: half a thought');

  await draftsSaved(me.page);
  await reload(me.page);
  await expect(chatRow(me.page, friend)).toContainText('Draft: half a thought');
  await chatRow(me.page, friend).click();
  await expect(composer(me.page, friend)).toHaveValue('half a thought');
  await composer(me.page, friend).press('Enter');
  await expect(bubble(friend.page, 'half a thought')).toBeVisible();
  await reload(me.page); // at once: the sent text mustn't come back as a draft
  await expect(chatRow(me.page, friend)).toContainText('You: half a thought');
  await expect(chatRow(me.page, friend)).not.toContainText('Draft');
});

test('a sent message never shows twice', async ({ browser }) => {
  const me = await join(browser, 'lin');
  const friend = await join(browser, 'moe', DESKTOP);
  await befriend(me, friend);
  // Looks after every change of the page: the second copy used to be there for a moment only.
  await me.page.evaluate(() => {
    const w = window as unknown as { most: number };
    w.most = 0;
    new MutationObserver(() => {
      const shown = [...document.querySelectorAll('.bubble')].filter((b) => b.textContent?.includes('only once')).length;
      w.most = Math.max(w.most, shown);
    }).observe(document.body, { childList: true, subtree: true });
  });
  for (let i = 0; i < 5; i++) {
    await say(me.page, friend.username, `only once ${i}`);
  }
  await expect(bubble(friend.page, 'only once 4')).toBeVisible();
  expect(await me.page.evaluate(() => (window as unknown as { most: number }).most)).toBe(5);
});

test('formatting and links show as such, and markup stays text', async ({ browser }) => {
  const me = await join(browser, 'jan');
  const friend = await join(browser, 'kay', DESKTOP);
  await befriend(me, friend);
  const input = composer(me.page, friend);
  await input.fill('*loud* _soft_ ~gone~ `x = 1` snake_case_name');
  await input.press('Shift+Enter');
  await input.pressSequentially('see https://example.com/a. <b>not bold</b>');
  await input.press('Enter');
  await sent(me.page, 'snake_case_name');
  for (const page of [me.page, friend.page]) {
    const text = bubble(page, 'snake_case_name').locator('.text');
    await expect(text.locator('b')).toHaveText('loud');
    await expect(text.locator('i')).toHaveText('soft');
    await expect(text.locator('s')).toHaveText('gone');
    await expect(text.locator('code')).toHaveText('x = 1');
    await expect(text.getByRole('link')).toHaveAttribute('href', 'https://example.com/a');
    await expect(text).toContainText('<b>not bold</b>');
  }
});
