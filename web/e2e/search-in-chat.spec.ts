import { Page, expect, test } from '@playwright/test';
import { befriend, bubble, join, openApp, openChatWith, sendTo } from './helpers';

/** Search in chat (product-spec.md §3.9), over the messages the browser holds. */

const DESKTOP = { viewport: { width: 1440, height: 900 }, hasTouch: false };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page) => page.getByRole('searchbox', { name: 'Search in this chat' });
const count = (page: Page) => page.locator('app-message-search-bar .count').filter({ visible: true });
const status = (page: Page) => page.locator('app-message-search-bar [role=status]');
const results = (page: Page) => page.getByRole('region', { name: 'Search results' }).getByRole('button');
const current = (page: Page) => page.locator('.msg.found');

async function say(page: Page, to: string, ...texts: string[]) {
  for (const text of texts) {
    await page.getByLabel(`Message ${to}`).fill(text);
    await page.keyboard.press('Enter');
  }
  // They go out one at a time, and one test sends dozens.
  await expect(page.locator('.msg.pending')).toHaveCount(0, { timeout: 20_000 });
}

test('steps through the matches, follows changes and works offline', async ({ browser }) => {
  const me = await join(browser, 'ann');
  const pal = await join(browser, 'ben', DESKTOP);
  await sendTo(me, pal, 'Deploy on Friday');
  await say(me.page, pal.username, 'lunch?', 'the *deploy* went fine', 'https://deploy.example.com/log');

  await button(me.page, 'Search in this chat').click();
  await expect(field(me.page)).toBeFocused();
  await me.page.keyboard.type('deploy');
  await expect(count(me.page)).toHaveText('1 of 3');
  await expect(current(me.page)).toContainText('https://deploy.example.com/log');
  await expect(current(me.page).getByRole('link')).toHaveAttribute('href', 'https://deploy.example.com/log');
  await expect(status(me.page)).toContainText('The whole chat was searched.');

  // Enter and ↑ go to older matches, and stop at the oldest.
  await me.page.keyboard.press('Enter');
  await expect(count(me.page)).toHaveText('2 of 3');
  await expect(current(me.page).locator('mark')).toHaveText('deploy');
  await button(me.page, 'Older match').click();
  await expect(count(me.page)).toHaveText('3 of 3');
  await expect(button(me.page, 'Older match')).toBeDisabled();
  await me.page.keyboard.press('Enter');
  await expect(count(me.page)).toHaveText('3 of 3');
  await expect(current(me.page)).toContainText('Deploy on Friday');
  await button(me.page, 'Newer match').click();
  await expect(count(me.page)).toHaveText('2 of 3');

  // A new match is counted without moving the one being looked at.
  await openChatWith(pal.page, me);
  await pal.page.getByRole('button', { name: 'Accept' }).click();
  await say(pal.page, me.username, 'deploy again?');
  await expect(count(me.page)).toHaveText('3 of 4');
  await expect(current(me.page)).toContainText('the deploy went fine');

  await me.page.context().setOffline(true);
  await field(me.page).fill('friday deploy');
  await expect(count(me.page)).toHaveText('1 of 1');
  await field(me.page).fill('(nothing');
  await expect(status(me.page)).toContainText('No messages match “(nothing”.');
  await expect(me.page.locator('mark')).toHaveCount(0);

  await field(me.page).press('Escape');
  await expect(field(me.page)).toHaveCount(0);
  await expect(button(me.page, 'Search in this chat')).toBeFocused();
});

test('the results list jumps to a message', async ({ browser }, info) => {
  const phone = info.project.name === 'phone';
  const me = await join(browser, 'cat');
  const pal = await join(browser, 'dan', DESKTOP);
  await sendTo(me, pal, 'first plan');
  await say(me.page, pal.username, ...Array.from({ length: 25 }, (_, i) => `filler ${i}`), 'second plan');

  await me.page.keyboard.press('ControlOrMeta+f');
  await field(me.page).fill('plan');
  if (phone) {
    await expect(results(me.page)).toHaveCount(0);
    await button(me.page, 'Results list').click();
  }
  await expect(results(me.page)).toHaveCount(2);
  await expect(results(me.page).first()).toContainText('You');
  await expect(results(me.page).first()).toHaveAttribute('aria-current', 'true');
  await expect(bubble(me.page, 'first plan')).not.toBeInViewport();
  await results(me.page).last().click();
  await expect(current(me.page)).toContainText('first plan');
  await expect(bubble(me.page, 'first plan')).toBeInViewport();

  if (phone) {
    await expect(button(me.page, 'Results list')).toBeFocused();
    // Back closes the list, then the search, then the chat.
    await button(me.page, 'Results list').click();
    await me.page.goBack();
    await expect(results(me.page)).toHaveCount(0);
    await expect(field(me.page)).toBeVisible();
    await me.page.goBack();
    await expect(field(me.page)).toHaveCount(0);
    await expect(bubble(me.page, 'first plan')).toBeVisible();
    await me.page.goBack();
    await expect(me.page.locator('app-chat-room')).toHaveCount(0);
  }
});

test('searches older messages when asked, and says so when it can’t', async ({ browser }) => {
  test.slow();
  const me = await join(browser, 'eli');
  const pal = await join(browser, 'flo', DESKTOP);
  await befriend(me, pal);
  await say(me.page, pal.username, 'the needle', ...Array.from({ length: 55 }, (_, i) => `hay ${i}`));
  // Half each: one person sending them all this fast would be slowed down.
  await say(pal.page, me.username, ...Array.from({ length: 55 }, (_, i) => `hay ${i + 55}`));

  // A browser that only has the newest page.
  const fresh = await openApp(browser, me.username);
  await openChatWith(fresh, pal);
  await expect(bubble(fresh, 'hay 109')).toBeVisible();
  await button(fresh, 'Search in this chat').click();
  await field(fresh).fill('needle');
  await expect(status(fresh)).toContainText('No messages match “needle” on this device, back to');

  await fresh.context().setOffline(true);
  await button(fresh, 'Search older messages').click();
  await expect(status(fresh)).toContainText("Couldn't load older messages.", { timeout: 20_000 });
  await fresh.context().setOffline(false);
  await expect(fresh.getByText(/You're offline|Connecting to the chat server/)).toHaveCount(0, { timeout: 20_000 });

  await button(fresh, 'Search older messages').click();
  await expect(current(fresh)).toContainText('the needle');
  await expect(current(fresh)).toBeInViewport();
  await expect(button(fresh, 'Search older messages')).toHaveCount(0);
});
