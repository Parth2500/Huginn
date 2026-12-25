import { Page, expect, test } from '@playwright/test';
import { DESKTOP, bubble, composer, befriend, join } from './helpers';

/**
 * Killing the API mid-conversation loses nothing, and pending sends complete (roadmap.md, 0.4).
 * It takes the API away from everyone, so its project runs alone, after the others.
 */

const api = (action: 'stop' | 'start') => fetch(`http://127.0.0.1:3001/${action}`, { method: 'POST' });

test.afterEach(async () => {
  await api('start');
  // Answering again, so a retry doesn't begin on a server that's still starting.
  await expect.poll(() => fetch('http://127.0.0.1:3000/api/auth/session').then(() => true, () => false)).toBe(true);
});

/** How many unsent messages the device itself holds, not just the page. */
const savedOnDevice = (page: Page) =>
  page.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const { name } = (await indexedDB.databases()).find((d) => d.name?.startsWith('huginn-'))!;
    const db = await done(indexedDB.open(name!));
    const count = await done(db.transaction('outbox').objectStore('outbox').count());
    db.close();
    return count;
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

  // The page itself goes too: what was written is on the device. A message shows a moment before
  // it's saved, and a reload in that moment would drop it.
  await expect.poll(() => savedOnDevice(me.page)).toBe(2);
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
