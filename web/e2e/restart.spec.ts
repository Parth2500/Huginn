import { expect, test } from '@playwright/test';
import { DESKTOP, bubble, composer, befriend, join } from './helpers';

/**
 * Killing the API mid-conversation loses nothing, and pending sends complete (roadmap.md, 0.4).
 * It takes the API away from everyone, so its project runs alone, after the others.
 */

const api = (action: 'stop' | 'start') => fetch(`http://127.0.0.1:3001/${action}`, { method: 'POST' });

test.afterEach(async () => {
  await api('start');
});

test('messages written while the server is down are sent once, in order, when it returns', async ({ browser }) => {
  const me = await join(browser, 'uma');
  const friend = await join(browser, 'vic', DESKTOP);
  await befriend(me, friend);

  await api('stop');
  await expect(me.page.getByText("You're offline.")).toBeVisible();
  for (const text of ['written offline, one', 'written offline, two']) {
    await composer(me.page, friend).fill(text);
    await me.page.keyboard.press('Enter');
  }
  await expect(me.page.locator('.msg.pending')).toHaveCount(2);

  // The page itself goes too: what was written is on the device.
  await me.page.reload();
  await me.page.locator('.room-list .row .room', { hasText: friend.username }).click();
  await expect(me.page.locator('.msg.pending')).toHaveCount(2);
  await expect(bubble(me.page, 'hello')).toBeVisible();

  await api('start');
  await expect(me.page.locator('.msg.pending')).toHaveCount(0, { timeout: 30_000 });
  for (const page of [me.page, friend.page]) {
    await expect(page.locator('.bubble', { hasText: 'written offline' })).toContainText(
      ['written offline, one', 'written offline, two'],
      { timeout: 30_000 },
    );
  }
  await friend.page.reload();
  await friend.page.locator('.room-list .row .room', { hasText: me.username }).click();
  await expect(bubble(friend.page, 'written offline')).toHaveCount(2);
});
