import { Browser, BrowserContextOptions, Page, expect } from '@playwright/test';

const PASSWORD = 'Secret#123';
let count = 0;

export interface Person {
  page: Page;
  username: string;
}

/** Signs in through the API and opens the app in a browser of its own, with nothing stored. */
export async function openApp(browser: Browser, username: string, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext(options);
  const signedIn = await context.request.post('/api/auth/login', {
    data: { email: `${username}@e2e.test`, password: PASSWORD },
  });
  expect(signedIn.ok()).toBe(true);
  const page = await context.newPage();
  await page.goto('/private/dashboard');
  await expect(page.locator('.side-head .net')).toHaveCount(0);
  return page;
}

/** A new account, signed in. Names are unique, so tests can share one database. */
export async function join(browser: Browser, name: string, options: BrowserContextOptions = {}): Promise<Person> {
  const username = `${name}${Date.now().toString(36)}${process.pid.toString(36)}${count++}`.slice(0, 24);
  const context = await browser.newContext();
  const created = await context.request.post('/api/auth/register', {
    data: { email: `${username}@e2e.test`, username, password: PASSWORD },
  });
  expect(created.ok()).toBe(true);
  await context.close();
  return { username, page: await openApp(browser, username, options) };
}

/** Finds someone in the rail's search, opens the chat with them and sends a message. */
export async function sendTo({ page }: Person, to: Person, text: string) {
  await openChatWith(page, to);
  await page.getByLabel(`Message ${to.username}`).fill(text);
  await page.keyboard.press('Enter');
  await expect(bubble(page, text)).toBeVisible();
  // Stored by the server, not just waiting in the outbox.
  await expect(page.locator('.msg.pending')).toHaveCount(0);
}

export async function openChatWith(page: Page, to: Person) {
  await page.getByRole('combobox', { name: 'Search people and chats' }).fill(to.username);
  await page.getByRole('option', { name: new RegExp(to.username) }).first().click();
}

export const bubble = (page: Page, text: string) => page.locator('.bubble', { hasText: text });

/** The row above the chat list. */
export const requestsRow = (page: Page) => page.getByRole('button', { name: /^Message requests, / });

/** A chat in the main list. */
export const chatRow = (page: Page, person: Person) =>
  page.locator('.room-list .row .room', { hasText: person.username });

/** Settings, from the account bar or the phone's You tab, at one of its sections. */
export async function openSettings(page: Page, section: string) {
  await page.getByRole('button', { name: /^(Settings|You)$/ }).filter({ visible: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: section }).click();
}

/** Two people who share a chat: a message, accepted. Both end up with the chat open. */
export async function befriend(a: Person, b: Person) {
  await sendTo(a, b, `hello ${b.username}`);
  await requestsRow(b.page).click();
  await b.page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(b.page.getByLabel(`Message ${a.username}`)).toBeVisible();
}
