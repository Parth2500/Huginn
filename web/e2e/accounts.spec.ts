import { Page, expect, test } from '@playwright/test';
import { PASSWORD, chatRow, join, newUsername, openSettings, register, sendTo } from './helpers';

/** Creating an account, signing in and signing out (product-spec.md, milestone 0.5). */

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function signIn(page: Page, username: string, password: string) {
  await page.getByLabel('Email').fill(`${username}@e2e.test`);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await button(page, 'Sign in').click();
}

async function signOut(page: Page) {
  if (!(await button(page, 'Sign out').isVisible())) {
    await openSettings(page); // a phone keeps it at the end of your profile
  }
  await button(page, 'Sign out').filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/public\/login/);
}

test('creating an account opens the app, and it can sign out and back in', async ({ page }) => {
  const username = newUsername('nia');
  await page.goto('/public/register');
  await page.getByLabel('Email').fill(`${username}@e2e.test`);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await button(page, 'Create account').click();
  await expect(page.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();

  await signOut(page);
  await signIn(page, username, PASSWORD);
  await expect(page).toHaveURL(/\/private\/dashboard/);
  await expect(page.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();
});

test('the register form says what is wrong before sending anything', async ({ browser, page }) => {
  const taken = await register(browser, 'max');
  await page.goto('/public/register');
  await page.getByLabel('Email').fill('not an email');
  await page.getByLabel('Username').fill(taken.username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill('something else');
  await button(page, 'Create account').click();
  await expect(page.getByText('Enter a valid email, like you@example.com.')).toBeVisible();
  await expect(page.getByLabel('Username')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText("The passwords don't match.")).toBeVisible();
  await expect(page).toHaveURL(/\/public\/register/);
});

test('a wrong password and an unknown email get the same answer', async ({ browser, page }) => {
  const account = await register(browser, 'ned');
  await page.goto('/public/login');
  await signIn(page, account.username, 'Wrong#123');
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  const answer = await alert.innerText();
  await signIn(page, newUsername('nobody'), PASSWORD);
  await expect(button(page, 'Sign in')).toBeEnabled();
  await expect(alert).toHaveText(answer);
});

test('the app asks a signed-out visitor to sign in', async ({ page }) => {
  await page.goto('/private/dashboard');
  await expect(page).toHaveURL(/\/public\/login/);
});

test('signing out reaches the other tab and leaves nothing for the next person', async ({ browser }) => {
  const me = await join(browser, 'oz');
  const friend = await register(browser, 'pat');
  const next = await register(browser, 'quin');
  await sendTo(me, friend, 'just between us');
  const tab = await me.page.context().newPage();
  await tab.goto('/private/dashboard');
  await expect(chatRow(tab, friend)).toBeVisible();

  await signOut(tab);
  await expect(me.page).toHaveURL(/\/public\/login/);
  await signIn(tab, next.username, PASSWORD);
  await expect(tab.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();
  await expect(chatRow(tab, friend)).toHaveCount(0);
});
