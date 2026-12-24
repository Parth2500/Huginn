import { Page, expect, test } from '@playwright/test';
import { Person, chatRow, join, openApp, requestsRow, sendTo } from './helpers';

/** Grouped search (product-spec.md §2.1), between real browsers. */

const DESKTOP = { viewport: { width: 1440, height: 900 }, hasTouch: false };
const field = (page: Page) => page.getByRole('combobox', { name: 'Search people and chats' });
const section = (page: Page, name: string) => page.getByRole('listbox').getByRole('group', { name });
const highlighted = (page: Page) => page.locator('[role="option"][aria-selected="true"]');

/** `me` writes to `other`, who accepts: they're contacts. */
async function befriend(me: Person, other: Person) {
  await sendTo(me, other, 'hello');
  await requestsRow(other.page).click();
  await other.page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(me.page.locator('.msg .state').last()).toHaveAttribute('title', 'Read');
}

async function backToList(page: Page) {
  const back = page.locator('app-chat-room').getByRole('button', { name: 'Back to chats' });
  if (await back.isVisible()) {
    await back.click();
  }
}

/** Accounts that share a prefix nobody else has, without a browser each. */
async function crowd(page: Page, prefix: string, count: number) {
  for (let i = 0; i < count; i++) {
    const username = `${prefix}${i}`;
    const made = await page.request.post('/api/auth/register', {
      data: { email: `${username}@e2e.test`, username, password: 'Secret#123' },
    });
    expect(made.ok()).toBe(true);
  }
}

test('groups results into contacts, groups and new people, and opens each', async ({ browser }) => {
  const tag = `g${Date.now().toString(36)}`;
  const me = await join(browser, 'una');
  const friend = await join(browser, `${tag}f`, DESKTOP);
  const other = await join(browser, `${tag}o`, DESKTOP);
  const stranger = await join(browser, `${tag}s`, DESKTOP);
  await befriend(me, friend);
  await backToList(me.page);
  await befriend(me, other);
  await backToList(me.page);

  await field(me.page).fill(tag);
  await expect(section(me.page, 'Contacts').getByRole('option')).toHaveCount(2);
  await expect(section(me.page, 'New people').getByRole('option')).toHaveCount(1);
  await expect(section(me.page, 'Groups')).toHaveCount(0);

  await me.page.getByRole('option', { name: new RegExp(stranger.username) }).click();
  await expect(me.page.getByLabel(`Message ${stranger.username}`)).toBeVisible();
  await backToList(me.page);
  // Nothing is created until the first message.
  await expect(chatRow(me.page, stranger)).toHaveCount(0);

  await field(me.page).fill(friend.username);
  await me.page.getByRole('option', { name: new RegExp(friend.username) }).click();
  await expect(me.page.locator('.bubble', { hasText: 'hello' })).toBeVisible();
});

test('the keyboard reaches every group, Show all included', async ({ browser }) => {
  const prefix = `k${Date.now().toString(36)}`;
  const me = await join(browser, 'kai');
  // Registering signs the new account in, so keep it away from this page's session.
  const elsewhere = await (await browser.newContext()).newPage();
  await crowd(elsewhere, prefix, 7);

  await field(me.page).fill(prefix);
  const people = section(me.page, 'New people').getByRole('option');
  await expect(people).toHaveCount(6);
  await expect(me.page.getByRole('status').filter({ hasText: '5 or more new people.' })).toBeAttached();
  await expect(highlighted(me.page)).toContainText(`${prefix}0`);
  await me.page.keyboard.press('ArrowUp');
  await expect(highlighted(me.page)).toHaveAccessibleName('Show all new people');
  await me.page.keyboard.press('Enter');
  await expect(people).toHaveCount(7);
  await expect(highlighted(me.page)).toContainText(`${prefix}5`);
  await expect(field(me.page)).toBeFocused();
  await expect(field(me.page)).toHaveAttribute('aria-activedescendant', (await highlighted(me.page).getAttribute('id'))!);
  await me.page.keyboard.press('Enter');
  await expect(me.page.getByLabel(`Message ${prefix}5`)).toBeVisible();
});

test('without the server, chats on this device still show, and Try again brings the rest', async ({ browser }) => {
  const me = await join(browser, 'ola');
  const friend = await join(browser, 'pia', DESKTOP);
  await befriend(me, friend);
  await backToList(me.page);
  await me.page.route('**/api/search?*', (route) => route.abort());
  await field(me.page).fill(friend.username);
  await expect(me.page.getByText("Couldn't reach the server. These are the chats on this device.", { exact: true })).toBeVisible();
  await expect(section(me.page, 'Contacts').getByRole('option')).toHaveCount(1);

  await field(me.page).fill('zzqqxx');
  await expect(me.page.getByText("Couldn't search right now. Check your connection.", { exact: true }).last()).toBeVisible();
  await me.page.unroute('**/api/search?*');
  await me.page.getByRole('button', { name: 'Try again' }).click();
  await expect(me.page.locator('.none', { hasText: 'No chats or people match “zzqqxx”.' })).toBeVisible();
  await me.page.keyboard.press('Escape');
  await expect(chatRow(me.page, friend)).toBeVisible();
});

test('a group is found by its name or a member, even before its chat is on this device', async ({ browser }) => {
  const tag = `m${Date.now().toString(36)}`;
  const me = await join(browser, 'rae', DESKTOP);
  const one = await join(browser, `${tag}a`, DESKTOP);
  const two = await join(browser, `${tag}b`, DESKTOP);
  await befriend(me, one);
  await befriend(me, two);
  // More groups than the first page of the chat list holds, made without clicking through each.
  await me.page.evaluate(
    async ({ names, tag }) => {
      const dashboard = (window as any).ng.getComponent(document.querySelector('app-dashboard'));
      const members = dashboard.people().filter((user: any) => names.includes(user.username));
      for (let i = 0; i <= 31; i++) {
        await dashboard.chatService.createGroup({ title: `Crew ${tag} ${i}`, memberIds: members.map((user: any) => user.Id) });
      }
    },
    { names: [one.username, two.username], tag },
  );

  const fresh = await openApp(browser, me.username);
  await expect(fresh.locator('.room-list .row').first()).toBeVisible();
  await expect(fresh.locator('.room-list')).not.toContainText(`Crew ${tag} 0`);
  await field(fresh).fill(two.username);
  await expect(section(fresh, 'Groups').getByRole('option')).toHaveCount(6);
  await expect(section(fresh, 'Groups').getByRole('option').first()).toContainText(two.username);

  await field(fresh).fill(`crew ${tag} 0`);
  const row = section(fresh, 'Groups').getByRole('option');
  await expect(row).toContainText('3 members');
  await row.click();
  await expect(fresh.locator('.room-head')).toContainText(`Crew ${tag} 0`);
});
