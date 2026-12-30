import { Page, expect, test } from '@playwright/test';
import { DESKTOP, befriend, bubble, join, longPress, reload, say } from './helpers';

/** Reactions (product-spec.md §10), between real browsers. */

const row = (page: Page, text: string) =>
  page.locator('app-chat-message', { has: page.locator('.bubble', { hasText: text }) });
const chip = (page: Page, text: string, name: RegExp) => row(page, text).getByRole('button', { name });
const isPhone = () => test.info().project.name === 'phone';

/** Opens the quick reactions: from the pill beside the bubble, or on a phone by long-pressing it. */
async function openBar(page: Page, text: string) {
  const bar = page.getByRole('group', { name: 'React' });
  if (isPhone()) {
    await longPress(bubble(page, text), bar);
  } else {
    await bubble(page, text).hover();
    await row(page, text).getByRole('button', { name: 'React', exact: true }).click();
  }
  return bar;
}

test('a reaction shows for both people, can be changed, and can be taken back', async ({ browser }) => {
  const me = await join(browser, 'rae');
  const friend = await join(browser, 'sol', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'we got the flat!');

  await (await openBar(me.page, 'we got the flat!')).getByRole('button', { name: 'thumbs up' }).click();
  await expect(chip(me.page, 'we got the flat!', /^thumbs up, from you/)).toBeVisible();
  await expect(chip(friend.page, 'we got the flat!', /^thumbs up, 1\./)).toBeVisible();

  // Another one replaces it, from the picker this time.
  await (await openBar(me.page, 'we got the flat!')).getByRole('button', { name: 'More reactions' }).click();
  const picker = me.page.getByRole('dialog', { name: 'Choose a reaction' });
  await picker.getByRole('searchbox', { name: 'Search emoji' }).fill('celebrate');
  await picker.getByRole('button', { name: 'party, celebrate' }).click();
  await expect(picker).toHaveCount(0);
  await expect(chip(friend.page, 'we got the flat!', /^party, celebrate, 1\./)).toBeVisible();
  await expect(chip(friend.page, 'we got the flat!', /^thumbs up/)).toHaveCount(0);

  // Kept on the server and on the device.
  await reload(me.page);
  if (isPhone()) {
    await me.page.locator('.room-list .row .room', { hasText: friend.username }).click();
  } else if (!(await bubble(me.page, 'we got the flat!').isVisible())) {
    await me.page.locator('.room-list .row .room', { hasText: friend.username }).click();
  }
  await chip(me.page, 'we got the flat!', /^party/).click();
  const who = me.page.getByRole('dialog', { name: '1 reaction' });
  await expect(who.getByText('You')).toBeVisible();
  await who.getByRole('button', { name: 'Remove' }).click();
  await expect(who).toHaveCount(0);
  await expect(row(friend.page, 'we got the flat!').locator('app-reaction-chips')).toHaveCount(0);

  // The list stays closed when the message gets a reaction again.
  await (await openBar(friend.page, 'we got the flat!')).getByRole('button', { name: 'thumbs up' }).click();
  await expect(chip(me.page, 'we got the flat!', /^thumbs up, 1\./)).toBeVisible();
  await expect(who).toHaveCount(0);
});

test('two people with the same reaction count as two, and the list says who', async ({ browser }) => {
  const me = await join(browser, 'tia');
  const friend = await join(browser, 'uma', DESKTOP);
  await befriend(me, friend);
  await say(me.page, friend.username, 'dinner at eight');
  await (await openBar(me.page, 'dinner at eight')).getByRole('button', { name: 'red heart' }).click();
  await bubble(friend.page, 'dinner at eight').hover();
  await row(friend.page, 'dinner at eight').getByRole('button', { name: 'React', exact: true }).click();
  await friend.page.getByRole('group', { name: 'React' }).getByRole('button', { name: 'red heart' }).click();

  const mine = chip(me.page, 'dinner at eight', /^red heart, 2, with yours/);
  await expect(mine).toBeVisible();
  await mine.click();
  const who = me.page.getByRole('dialog', { name: '2 reactions' });
  await expect(who.getByRole('listitem')).toHaveCount(2);
  await expect(who.getByText(friend.username)).toBeVisible();
  await me.page.keyboard.press('Escape');
  await expect(who).toHaveCount(0);
  await expect(mine).toBeFocused();
});

test('the quick reactions work with the keyboard alone', async ({ browser }) => {
  test.skip(isPhone(), 'the pill is for pointer and keyboard');
  const me = await join(browser, 'vic');
  const friend = await join(browser, 'wes', DESKTOP);
  await befriend(me, friend);
  await say(friend.page, me.username, 'keys only');
  const react = row(me.page, 'keys only').getByRole('button', { name: 'React', exact: true });
  await react.focus();
  await me.page.keyboard.press('Enter');
  const bar = me.page.getByRole('group', { name: 'React' });
  await expect(bar.getByRole('button', { name: 'thumbs up' })).toBeFocused();
  await me.page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect(react).toBeFocused();
  await me.page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: 'thumbs up' })).toBeFocused();
  await me.page.keyboard.press('Tab');
  await me.page.keyboard.press('Enter');
  await expect(chip(me.page, 'keys only', /^red heart, from you/)).toBeVisible();
});
