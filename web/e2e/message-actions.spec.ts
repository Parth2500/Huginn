import { Page, expect, test } from '@playwright/test';
import { DESKTOP, bubble, composer, befriend, join, longPress, reload, say, sent } from './helpers';

/** What you can do to a message (product-spec.md §3.2–3.6), between real browsers. */

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const message = (page: Page, text: string | RegExp) => page.locator('.msg', { has: page.locator('.bubble', { hasText: text }) });
const deleteDialog = (page: Page) => page.getByRole('dialog', { name: /^Delete / });

/** Picks an action for one message: from its ⋯ menu, or on a phone by long-pressing it. */
async function act(page: Page, text: string | RegExp, action: 'Reply' | 'Edit' | 'Info' | 'Copy' | 'Delete', phone = test.info().project.name === 'phone') {
  if (phone) {
    const bar = page.getByRole('toolbar', { name: 'Actions for selected messages' });
    await longPress(bubble(page, text), bar);
    await bar.getByRole('button', { name: action }).click();
    return;
  }
  await bubble(page, text).hover();
  await message(page, text).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: { Copy: 'Copy text', Delete: 'Delete…' }[action as string] ?? action }).click();
}

test('a reply quotes the message, and the quote leads back to it', async ({ browser }) => {
  const me = await join(browser, 'abe');
  const friend = await join(browser, 'bix', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'where shall we meet?');
  await act(me.page, 'where shall we meet?', 'Reply');
  await expect(me.page.getByText(`Replying to ${friend.username}`)).toBeVisible();
  await expect(composer(me.page, friend)).toBeFocused();
  await me.page.keyboard.type('at the bridge');
  await me.page.keyboard.press('Enter');
  await sent(me.page, 'at the bridge');
  await expect(me.page.getByText(`Replying to ${friend.username} ·`)).toHaveCount(0);

  const quote = bubble(friend.page, 'at the bridge').getByRole('button', {
    name: 'Replying to You: where shall we meet?. Show it.',
  });
  await expect(quote).toBeVisible();

  // Push both off the screen, then come back up to the reply and follow its quote.
  const original = message(me.page, 'where shall we meet?').first();
  await say(me.page, friend.username, `a long story${'\n.'.repeat(60)}`);
  await act(me.page, 'a long story', 'Reply');
  await expect(composer(me.page, friend)).toBeFocused();
  await me.page.keyboard.type('the end');
  await me.page.keyboard.press('Enter');
  await sent(me.page, 'the end');
  const back = bubble(me.page, 'the end').getByRole('button', { name: /^Replying to You: a long story/ });
  await expect(back).toBeInViewport();
  await expect(original).not.toBeInViewport();
  await bubble(me.page, 'at the bridge').getByRole('button', { name: /^Replying to/ }).scrollIntoViewIfNeeded();
  await bubble(me.page, 'at the bridge').getByRole('button', { name: /^Replying to/ }).click();
  await expect(original).toBeInViewport();
});

test('an edit replaces the text for both people and says so', async ({ browser }) => {
  const me = await join(browser, 'cam');
  const friend = await join(browser, 'dee', DESKTOP);
  await befriend(me, friend);
  await say(me.page, friend.username, 'see you at tne');
  await act(me.page, 'see you at tne', 'Edit');
  await expect(composer(me.page, friend)).toHaveValue('see you at tne');
  await composer(me.page, friend).fill('see you at ten');
  await button(me.page, 'Save edit').click();
  for (const page of [me.page, friend.page]) {
    await expect(bubble(page, 'see you at ten').locator('.edited')).toBeVisible();
    await expect(bubble(page, 'see you at tne')).toHaveCount(0);
  }

  // ↑ in an empty composer edits your last message; Esc leaves it as it was.
  await composer(me.page, friend).press('ArrowUp');
  await expect(composer(me.page, friend)).toHaveValue('see you at ten');
  await composer(me.page, friend).fill('never mind');
  await me.page.keyboard.press('Escape');
  await expect(composer(me.page, friend)).toHaveValue('');
  await expect(bubble(me.page, 'see you at ten')).toBeVisible();
});

test('deleting for everyone leaves a tombstone; deleting for me only touches my copy', async ({ browser }) => {
  const me = await join(browser, 'edd');
  const friend = await join(browser, 'fia', DESKTOP);
  await befriend(me, friend);
  await say(me.page, friend.username, 'sent by mistake');
  await say(me.page, friend.username, 'not needed here');

  await act(me.page, 'sent by mistake', 'Delete');
  await expect(deleteDialog(me.page).getByRole('radio', { name: 'Delete for everyone' })).toBeChecked();
  await deleteDialog(me.page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(bubble(me.page, 'You deleted this message')).toBeVisible();
  await expect(bubble(friend.page, 'This message was deleted')).toBeVisible();
  await expect(bubble(friend.page, 'sent by mistake')).toHaveCount(0);

  await act(me.page, 'not needed here', 'Delete');
  await deleteDialog(me.page).getByRole('radio', { name: 'Delete for me' }).check();
  await deleteDialog(me.page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(bubble(me.page, 'not needed here')).toHaveCount(0);
  await reload(me.page);
  await me.page.locator('.room-list .row .room', { hasText: friend.username }).click();
  await expect(bubble(me.page, 'You deleted this message')).toBeVisible();
  await expect(bubble(me.page, 'not needed here')).toHaveCount(0);
  await expect(bubble(friend.page, 'not needed here')).toBeVisible();
});

test('deleting for everyone takes the text out of replies that quote it', async ({ browser }) => {
  const me = await join(browser, 'max');
  const friend = await join(browser, 'nan', DESKTOP);
  await befriend(me, friend);
  await say(me.page, friend.username, 'a slip of the tongue');
  await act(friend.page, 'a slip of the tongue', 'Reply', false);
  await expect(composer(friend.page, me)).toBeFocused();
  await friend.page.keyboard.type('what was that?');
  await friend.page.keyboard.press('Enter');
  const quotes = [me, friend].map(({ page }) => bubble(page, 'what was that?').locator('.quote-text'));
  for (const quote of quotes) {
    await expect(quote).toHaveText('a slip of the tongue');
  }
  // Its own text: the reply holds the same words, below it.
  await act(me.page, /: a slip of the tongue/, 'Delete');
  await deleteDialog(me.page).getByRole('button', { name: 'Delete', exact: true }).click();
  for (const quote of quotes) {
    await expect(quote).not.toContainText('slip');
  }
});

test('someone else’s message can only be deleted for me', async ({ browser }) => {
  const me = await join(browser, 'gwen');
  const friend = await join(browser, 'hugo', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'mine to keep');
  await act(me.page, 'mine to keep', 'Delete');
  await expect(deleteDialog(me.page)).toBeVisible();
  await expect(deleteDialog(me.page).getByRole('radio')).toHaveCount(0);
  await deleteDialog(me.page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(bubble(me.page, 'mine to keep')).toHaveCount(0);
  await expect(bubble(friend.page, 'mine to keep')).toBeVisible();
});

test('copying takes one message as its text and several with their senders', async ({ browser }) => {
  const me = await join(browser, 'ian', { permissions: ['clipboard-read', 'clipboard-write'] });
  const friend = await join(browser, 'jo', DESKTOP);
  await befriend(me, friend);
  await say(me.page, friend.username, 'my line');
  await say(friend.page, me.username, 'their line');
  const clipboard = () => me.page.evaluate(() => navigator.clipboard.readText());

  await act(me.page, 'my line', 'Copy');
  await expect(me.page.getByText('Copied.')).toBeVisible();
  expect(await clipboard()).toBe('my line');

  await button(me.page, 'Select messages').click();
  await bubble(me.page, 'my line').click();
  await bubble(me.page, 'their line').click();
  await expect(me.page.getByRole('heading', { name: '2 selected' })).toBeVisible();
  await button(me.page, 'Copy').click();
  await expect(me.page.getByText('2 messages copied.')).toBeVisible();
  const lines = (await clipboard()).split('\n');
  expect(lines[0]).toMatch(/^You, \d\d:\d\d: my line$/);
  expect(lines[1]).toMatch(new RegExp(`^${friend.username}, \\d\\d:\\d\\d: their line$`));
  await expect(composer(me.page, friend)).toBeVisible();
});

test('message info says when a message was delivered and read', async ({ browser }) => {
  const me = await join(browser, 'kim');
  const friend = await join(browser, 'len', DESKTOP);
  await befriend(me, friend);
  await friend.page.context().close();
  await say(me.page, friend.username, 'any news?');
  await act(me.page, 'any news?', 'Info');
  const info = me.page.getByRole('dialog', { name: 'Message info' });
  await expect(info.getByRole('definition')).toHaveText(['Not yet', '—']);
  await me.page.getByRole('button', { name: 'Close message info' }).click();
  await expect(info).toHaveCount(0);

  await act(me.page, 'hello', 'Info');
  await expect(info.getByRole('definition')).toHaveText([/\d\d:\d\d/, /\d\d:\d\d/]);
});
