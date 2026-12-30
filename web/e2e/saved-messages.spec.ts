import { Page, expect, test } from '@playwright/test';
import { DESKTOP, ask, backToList, befriend, bubble, chatRow, chooseMore, join, longPress, say } from './helpers';

/** Saved messages (product-spec.md §10), between real browsers. */

const row = (page: Page, text: string) =>
  page.locator('app-chat-message', { has: page.locator('.bubble', { hasText: text }) });
const isPhone = () => test.info().project.name === 'phone';
const saved = (page: Page) => page.getByRole('list', { name: 'Saved messages' }).getByRole('listitem');

/** Save or Unsave: in the message's menu, or on a phone in the bar a long press brings. */
async function choose(page: Page, text: string, name: 'Save' | 'Unsave') {
  if (isPhone()) {
    const bar = page.getByRole('toolbar', { name: 'Actions for selected messages' });
    await longPress(bubble(page, text), bar);
    await bar.getByRole('button', { name, exact: true }).click();
  } else {
    await bubble(page, text).hover();
    await row(page, text).getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  }
}

test('a saved message gets a star, and its list leads back to it', async ({ browser }) => {
  const me = await join(browser, 'ada');
  const friend = await join(browser, 'bea', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'the door code is 4711');
  await choose(me.page, 'the door code is 4711', 'Save');
  await expect(row(me.page, 'the door code is 4711').getByTitle('Saved')).toBeVisible();
  await expect(row(friend.page, 'the door code is 4711').getByTitle('Saved')).toHaveCount(0);

  // Long after, with the message out of reach of the first page.
  const { chats } = await ask(friend.page.request, 'chats.list', {});
  for (let i = 0; i < 40; i++) {
    await ask(friend.page.request, 'message.send', { chatId: chats[0].id, text: `chatter ${i}`, clientMessageId: crypto.randomUUID() });
  }
  await backToList(me.page);
  await me.page.reload();
  await chooseMore(me.page, 'Saved messages');
  await expect(saved(me.page)).toHaveText(new RegExp(`${friend.username}.*the door code is 4711`));
  await saved(me.page).getByRole('button', { name: /door code/ }).click();
  await expect(bubble(me.page, 'the door code is 4711')).toBeInViewport();

  await choose(me.page, 'the door code is 4711', 'Unsave');
  await expect(row(me.page, 'the door code is 4711').getByTitle('Saved')).toHaveCount(0);
  await backToList(me.page);
  await expect(me.page.getByText('No saved messages')).toBeVisible();
  await me.page.getByRole('button', { name: 'Back to chats' }).click();
  await expect(chatRow(me.page, friend)).toBeVisible();
});

test('unsaving from the list can be undone, and a deleted message leaves it', async ({ browser }) => {
  const me = await join(browser, 'cleo');
  const friend = await join(browser, 'dora', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'first tip');
  await say(friend.page, me.username, 'second tip');
  await choose(me.page, 'first tip', 'Save');
  // On a phone it lies over the newest message for a moment.
  await me.page.getByRole('status').getByRole('button', { name: 'Dismiss' }).click();
  await choose(me.page, 'second tip', 'Save');
  await backToList(me.page);
  await chooseMore(me.page, 'Saved messages');
  await expect(saved(me.page)).toHaveText([/second tip/, /first tip/]);
  await saved(me.page).first().getByRole('button', { name: /^Unsave/ }).click();
  await expect(saved(me.page)).toHaveText([/first tip/]);
  await me.page.getByRole('button', { name: 'Undo' }).click();
  await expect(saved(me.page)).toHaveText([/second tip/, /first tip/]);

  await bubble(friend.page, 'second tip').hover();
  await row(friend.page, 'second tip').getByRole('button', { name: 'More actions' }).click();
  await friend.page.getByRole('menuitem', { name: 'Delete…' }).click();
  await friend.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(saved(me.page)).toHaveText([/first tip/]);
});

test('the overflow menu works with the keyboard alone', async ({ browser }) => {
  test.skip(isPhone(), 'Needs a keyboard.');
  const me = await join(browser, 'eli');
  const more = me.page.locator('.list-more');
  await more.focus();
  await me.page.keyboard.press('Enter');
  await expect(me.page.getByRole('menuitem', { name: 'Saved messages' })).toBeFocused();
  await me.page.keyboard.press('ArrowDown');
  await expect(me.page.getByRole('menuitem', { name: 'Archived' })).toBeFocused();
  await me.page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(me.page.getByRole('menu')).toHaveCount(0);
  await me.page.keyboard.press('Enter');
  await expect(me.page.getByRole('menuitem', { name: 'Saved messages' })).toBeFocused();
  await me.page.keyboard.press('Enter');
  await expect(me.page.getByRole('heading', { name: 'Saved messages' })).toBeVisible();
  await expect(me.page.getByRole('button', { name: 'Back to chats' })).toBeFocused();
});
