import { Browser, Page, expect, test } from '@playwright/test';
import { DESKTOP, PASSWORD, ask, bubble, join, newUsername, openApp, register, say } from './helpers';

/** Joining a group by link (product-spec.md §4.9), from making the link to being let in. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const groupRow = (page: Page, title: string) => page.locator('.room-list .row .room', { hasText: title });
const info = (page: Page) => page.getByRole('dialog', { name: 'Group info' });
const line = (page: Page, text: string) => page.locator('.system-line', { hasText: text });

/** Me as the owner of a group with two people who aren't in a browser, open on my screen. */
async function withGroup(browser: Browser, name: string, title: string) {
  const me = await join(browser, name);
  const memberIds = await Promise.all(
    ['one', 'two'].map(async (other) => {
      const context = await browser.newContext();
      const username = newUsername(other);
      const email = `${username}@e2e.test`;
      await context.request.post('/api/auth/register', { data: { email, username, password: PASSWORD } });
      await context.request.post('/api/auth/login', { data: { email, password: PASSWORD } });
      await ask(context.request, 'settings.update', { groupAddPolicy: 'everyone' });
      const { Id } = await (await context.request.get('/api/users/me')).json();
      await context.close();
      return Id as number;
    }),
  );
  const created = await ask(me.page.context().request, 'group.create', { title, memberIds });
  expect(created).toMatchObject({ ok: true });
  await groupRow(me.page, title).click();
  await button(me.page, `Group info for ${title}`).click();
  await expect(info(me.page)).toBeVisible();
  return me;
}

/** Makes a link in the open Group info, and returns it. */
async function makeLink(page: Page, options: { approval?: boolean } = {}) {
  await button(page, 'Create invite link').click();
  await expect(info(page).getByLabel('Link works for')).toBeFocused();
  if (options.approval) {
    await info(page).getByLabel('Admins approve each person').check();
  }
  await button(page, 'Create link').click();
  await expect(info(page).getByRole('status')).toHaveText('Invite link created.');
  return (await info(page).locator('.link').first().innerText()).trim();
}

test('someone without a session signs in from the link and joins', async ({ browser }) => {
  const me = await withGroup(browser, 'ivy', 'Trail club');
  await me.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const link = await makeLink(me.page);
  // Keyboard only: the new link's button has the focus.
  await expect(button(me.page, 'Copy link')).toBeFocused();
  await me.page.keyboard.press('Enter');
  await expect(button(me.page, 'Copied')).toBeVisible();
  expect(await me.page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await button(me.page, 'Close group info').click();

  const guest = await register(browser, 'gus');
  const page = await (await browser.newContext(DESKTOP)).newPage();
  await page.goto(link);
  await expect(page.getByText('Sign in or create an account to open your group invite.')).toBeVisible();
  await page.getByLabel('Email').fill(`${guest.username}@e2e.test`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await button(page, 'Sign in').click();

  await expect(page.getByRole('heading', { name: 'Trail club' })).toBeVisible();
  await expect(page.getByText('Group · 3 members')).toBeVisible();
  await button(page, 'Join group').click();
  await expect(line(page, 'You joined with an invite link')).toBeVisible();
  await expect(line(me.page, `${guest.username} joined with an invite link`)).toBeVisible();
  await say(page, 'Trail club', 'thanks for the link');
  await expect(bubble(me.page, 'thanks for the link')).toBeVisible();

  // The link again: they're in already.
  await page.goto(link);
  await button(page, 'Open group').click();
  await expect(bubble(page, 'thanks for the link')).toBeVisible();
});

test('with approval on, an admin lets one person in and turns another down', async ({ browser }) => {
  const me = await withGroup(browser, 'jan', 'Book swap');
  const link = await makeLink(me.page, { approval: true });
  await expect(info(me.page).getByText('Admins approve', { exact: false }).first()).toBeVisible();
  await button(me.page, 'Close group info').click();

  const asks = async (name: string) => {
    const person = await register(browser, name);
    const page = await openApp(browser, person.username, DESKTOP);
    await page.goto(link);
    await button(page, 'Ask to join').click();
    const standing = page.getByRole('status').filter({ hasText: 'You asked to join.' });
    await expect(standing).toBeFocused();
    return { ...person, page };
  };
  const kim = await asks('kim');
  await expect(button(me.page, /^1 person wants to join/)).toBeVisible();
  const lee = await asks('lee');
  await button(me.page, /^2 people want to join/).click();
  await expect(info(me.page).getByRole('heading', { name: 'Asking to join (2)' })).toBeFocused();

  await button(me.page, `Let in ${kim.username}`).click();
  await expect(info(me.page).getByRole('status')).toHaveText(`${kim.username} joined.`);
  await expect(info(me.page).getByRole('heading', { name: 'Asking to join (1)' })).toBeFocused();
  await button(me.page, `Decline ${lee.username}`).click();
  await expect(info(me.page).getByRole('status')).toHaveText(`${lee.username} was turned down.`);
  await expect(info(me.page).getByRole('heading', { name: 'Invite links' })).toBeFocused();
  await button(me.page, 'Close group info').click();
  await expect(me.page.locator('.join-bar')).toHaveCount(0);

  await kim.page.goto('/private/dashboard');
  await groupRow(kim.page, 'Book swap').click();
  await expect(line(kim.page, 'You joined with an invite link')).toBeVisible();
  // Not an admin: no links to see.
  await button(kim.page, 'Group info for Book swap').click();
  await expect(info(kim.page).getByRole('heading', { name: 'Members (4)' })).toBeVisible();
  await expect(info(kim.page).getByRole('heading', { name: 'Invite links' })).toHaveCount(0);

  await lee.page.reload();
  await expect(lee.page.getByText('An admin turned down your request', { exact: false })).toBeVisible();
});

test('a revoked link stops working', async ({ browser }) => {
  const me = await withGroup(browser, 'moe', 'Pop-up');
  const link = await makeLink(me.page);
  await button(me.page, 'Revoke…').click();
  await me.page.getByRole('dialog', { name: 'Revoke this invite link?' }).getByRole('button', { name: 'Revoke link' }).click();
  await expect(info(me.page).getByRole('status')).toHaveText('Invite link revoked.');
  await expect(info(me.page).getByRole('heading', { name: 'Invite links' })).toBeFocused();
  await expect(info(me.page).locator('.link')).toHaveCount(0);

  const { page } = await join(browser, 'ned', DESKTOP);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: "This link doesn't work" })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Ask someone in the group for a new one.');
  await page.getByRole('link', { name: 'Go to your chats' }).click();
  await expect(page.locator('.side-head')).toBeVisible();
});

test('on an Android phone the link can go to the app', async ({ browser }) => {
  const me = await withGroup(browser, 'pam', 'Phone tree');
  const link = await makeLink(me.page);
  const app = `io.github.parth2500.huginn://join?link=${encodeURIComponent(link)}`;
  const phone = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36',
  });
  const page = await phone.newPage();
  // Before signing in here too: the app may be signed in already.
  await page.goto(link);
  await expect(page.getByRole('link', { name: 'Open in the Huginn app' })).toHaveAttribute('href', app);
  await page.getByLabel('Email').fill(`${me.username}@e2e.test`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await button(page, 'Sign in').click();
  // Already a member: nothing to join.
  await expect(button(page, 'Open group')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open in the Huginn app' })).toHaveCount(0);
});
