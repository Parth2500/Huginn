import { readFile } from 'node:fs/promises';
import { Page, expect, test } from '@playwright/test';
import { DESKTOP, PASSWORD, backToList, befriend, bubble, join, openApp, openSettings, reload, say } from './helpers';

/** Export my data and Delete my account (product-spec.md §7.1), on throwaway accounts. */

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Delete your account for good?' });
const openDelete = async (page: Page) => {
  await openSettings(page, 'Account');
  await page.getByRole('button', { name: 'Delete my account…' }).click();
};

test('exports a file with your profile and messages, and says so', async ({ browser }) => {
  const me = await join(browser, 'exa');
  const friend = await join(browser, 'exb', DESKTOP);
  await befriend(me, friend);
  await say(me.page, friend.username, 'keep this one');
  await openSettings(me.page, 'Account');

  const downloading = me.page.waitForEvent('download');
  await me.page.getByRole('button', { name: 'Export my data' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^huginn-export-\d{4}-\d\d-\d\d\.json$/);
  await expect(me.page.getByText('Your file is in your downloads.')).toBeVisible();
  const data = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(data.profile.username).toBe(me.username);
  expect(data.chats[0].messages.map((m: { text?: string }) => m.text)).toContain('keep this one');
});

test('says when the export fails, and lets you try again', async ({ browser }) => {
  const { page } = await join(browser, 'exc');
  await openSettings(page, 'Account');
  await page.route('**/api/account/export', (route) => route.abort());
  await page.getByRole('button', { name: 'Export my data' }).click();
  await expect(page.getByText("Couldn't export your data. Check your connection and try again.")).toBeVisible();
  await page.unroute('**/api/account/export');
  await page.getByRole('button', { name: 'Export my data' }).click();
  await expect(page.getByText('Your file is in your downloads.')).toBeVisible();
});

test('deletes nothing without the right password, or when you cancel', async ({ browser }) => {
  const me = await join(browser, 'dea');
  await openDelete(me.page);
  const password = dialog(me.page).getByLabel('Your password');
  await expect(password).toBeFocused();
  await me.page.keyboard.press('Enter');
  await expect(dialog(me.page).getByRole('alert')).toHaveText('Enter your password.');
  await password.fill('not it');
  await me.page.keyboard.press('Enter');
  await expect(dialog(me.page).getByRole('alert')).toHaveText("That password isn't right.");
  await expect(password).toBeFocused();

  await me.page.route('**/api/account/delete', (route) => route.abort());
  await dialog(me.page).getByRole('button', { name: 'Delete my account' }).click();
  await expect(dialog(me.page).getByRole('alert')).toContainText('nothing was deleted');

  await me.page.keyboard.press('Escape');
  await expect(dialog(me.page)).toHaveCount(0);
  await expect(me.page.getByRole('button', { name: 'Delete my account…' })).toBeFocused();
  await reload(me.page);
});

test('deletes the account everywhere, and the other person keeps the chat', async ({ browser }) => {
  const me = await join(browser, 'deb');
  const friend = await join(browser, 'dec', DESKTOP);
  await befriend(friend, me);
  await say(me.page, friend.username, 'my last words');
  await expect(bubble(friend.page, 'my last words')).toBeVisible();
  const elsewhere = await openApp(browser, me.username);

  await openDelete(me.page);
  await dialog(me.page).getByLabel('Your password').fill(PASSWORD);
  await me.page.keyboard.press('Enter');
  await expect(me.page).toHaveURL(/\/public\/login/);
  await expect(me.page.getByRole('status').filter({ hasText: 'Your account is deleted.' })).toBeVisible();
  await expect(me.page.getByText('You signed out.')).toHaveCount(0);
  await expect(elsewhere).toHaveURL(/\/public\/login/);
  // Nothing of the account is left in this browser.
  expect(await me.page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual([]);

  const check = async () => {
    await expect(friend.page.locator('.room-head')).toContainText('Deleted account');
    await expect(friend.page.locator('.room-head')).toContainText('This account no longer exists');
    await expect(friend.page.getByText('This person deleted their account.')).toBeVisible();
    await expect(friend.page.locator('.composer textarea')).toHaveCount(0);
    await expect(bubble(friend.page, 'my last words')).toBeVisible();
  };
  await check();
  await friend.page.getByRole('button', { name: 'View profile of Deleted account' }).first().click();
  const profile = friend.page.locator('app-profile-panel');
  await expect(profile).toContainText('This account no longer exists');
  await expect(profile.getByRole('button', { name: /Block|Message/ })).toHaveCount(0);
  await friend.page.keyboard.press('Escape');

  await reload(friend.page);
  await backToList(friend.page);
  await friend.page.locator('.room-list .row .room', { hasText: 'Deleted account' }).click();
  await check();

  // The password no longer works.
  await me.page.getByLabel('Email').fill(`${me.username}@e2e.test`);
  await me.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await me.page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(me.page.getByRole('alert')).toContainText("don't match");
});
