import { APIRequestContext, Browser, BrowserContextOptions, Locator, Page, expect } from '@playwright/test';

export const PASSWORD = 'Secret#123';
let count = 0;

export interface Account {
  username: string;
}

export interface Person extends Account {
  page: Page;
}

/** A second person's browser is always a desktop one: the project's viewport is for the first. */
export const DESKTOP = { viewport: { width: 1440, height: 900 }, hasTouch: false };

/** Signs in through the API and opens the app in a browser of its own, with nothing stored. */
export async function openApp(browser: Browser, username: string, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext(options);
  const signedIn = await context.request.post('/api/auth/login', {
    data: { email: `${username}@e2e.test`, password: PASSWORD },
  });
  expect(signedIn.ok()).toBe(true);
  const page = await context.newPage();
  await page.goto('/private/dashboard');
  await online(page);
  return page;
}

async function online(page: Page) {
  await expect(page.locator('.side-head')).toBeAttached();
  await expect(page.locator('.side-head .net')).toHaveCount(0);
}

/** Reloads the app and waits for its connection: until then it shows the device's copy, and refuses changes. */
export async function reload(page: Page) {
  await page.reload();
  await online(page);
}

export const newUsername = (name: string) =>
  `${name}${Date.now().toString(36)}${process.pid.toString(36)}${count++}`.slice(0, 24);

/** A new account nobody is signed in to. Names are unique, so tests can share one database. */
export async function register(browser: Browser, name: string): Promise<Account> {
  const username = newUsername(name);
  const context = await browser.newContext();
  const created = await context.request.post('/api/auth/register', {
    data: { email: `${username}@e2e.test`, username, password: PASSWORD },
  });
  expect(created.ok()).toBe(true);
  await context.close();
  return { username };
}

/** A new account, signed in. */
export async function join(browser: Browser, name: string, options: BrowserContextOptions = {}): Promise<Person> {
  const { username } = await register(browser, name);
  return { username, page: await openApp(browser, username, options) };
}

/**
 * One protocol request over the socket's HTTP transport, as whoever `request` is signed in as. For
 * setting up what would take many browsers; the tests themselves click.
 */
export async function ask(request: APIRequestContext, event: string, data: object): Promise<any> {
  const path = '/socket.io/?EIO=4&transport=polling';
  const opened = JSON.parse((await (await request.get(path)).text()).slice(1)) as { sid: string };
  const url = `${path}&sid=${opened.sid}`;
  const post = (packet: string) => request.post(url, { data: packet, headers: { 'content-type': 'text/plain' } });
  // Packets are separated by a record separator.
  const next = async (start: string): Promise<string> => {
    for (;;) {
      const response = await request.get(url);
      expect(response.ok()).toBe(true);
      const packet = (await response.text()).split('\x1e').find((p) => p.startsWith(start));
      if (packet) {
        return packet;
      }
    }
  };
  await post('40');
  // Before the server says hello it may not know who is asking yet, and refuse.
  await next('42["hello"');
  await post(`420${JSON.stringify([event, data])}`);
  // `430[…]` answers request 0.
  const answer = await next('430');
  await post('1');
  return JSON.parse(answer.slice(3))[0];
}

/** Two people who share a chat: a message, accepted and read. Both end up with the chat open. */
export async function befriend(a: Person, b: Person) {
  await backToList(a.page);
  await sendTo(a, b, `hello ${b.username}`);
  await backToList(b.page);
  await requestsRow(b.page).click();
  await b.page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(composer(b.page, a)).toBeVisible();
  await expect(a.page.locator('.msg.own .state').last()).toHaveAttribute('title', 'Read');
}

/** Finds someone in the rail's search, opens the chat with them and sends a message. */
export async function sendTo({ page }: Person, to: Account, text: string) {
  await openChatWith(page, to);
  await say(page, to.username, text);
}

/** Sends a message in the open chat, titled `title`. */
export async function say(page: Page, title: string, text: string) {
  // Clicked first, as a person would: right after a dialog closes, the composer can't take focus
  // for a moment, and `fill` alone would lose the text.
  await page.getByLabel(`Message ${title}`).click();
  await page.getByLabel(`Message ${title}`).fill(text);
  await page.keyboard.press('Enter');
  await sent(page, text);
}

/** Stored by the server, not just waiting in the outbox. */
export async function sent(page: Page, text: string) {
  await expect(page.locator('.msg:not(.pending) .bubble', { hasText: text })).toBeVisible();
  await expect(page.locator('.msg.pending')).toHaveCount(0);
}

export const composer = (page: Page, to: Account) => page.getByLabel(`Message ${to.username}`);

export async function openChatWith(page: Page, to: Account) {
  await page.getByRole('combobox', { name: 'Search people and chats' }).fill(to.username);
  await page.getByRole('option', { name: new RegExp(to.username) }).first().click();
}

export const bubble = (page: Page, text: string | RegExp) => page.locator('.bubble', { hasText: text });

/** The row above the chat list. */
export const requestsRow = (page: Page) => page.getByRole('button', { name: /^Message requests, / });

/** A chat in the main list. */
export const chatRow = (page: Page, person: Account) =>
  page.locator('.room-list .row .room', { hasText: person.username });

/** A choice in the chat list's overflow menu: "Select chats", "Saved messages" or "Archived". */
export async function chooseMore(page: Page, name: string) {
  await page.locator('.list-more').click();
  await page.getByRole('menuitem', { name }).click();
}

/** Leaves the open chat for the chat list, which a phone shows one at a time. */
export async function backToList(page: Page) {
  const back = page.locator('.room-head').getByRole('button', { name: 'Back to chats' });
  if (await back.isVisible()) {
    await back.click();
    await expect(page.locator('.room-head')).toHaveCount(0);
  }
}

/** A finger on the screen, sending `move` its position until it lifts. */
async function finger(target: Locator, gesture: (move: (dx: number) => Promise<unknown>) => Promise<void>) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const at = (dx: number) => [{ x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 }];
  const cdp = await target.page().context().newCDPSession(target.page());
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  await gesture((dx) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(dx) }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Swipes sideways by `dx` pixels: right when positive. */
export const swipe = (target: Locator, dx: number) =>
  finger(target, async (move) => {
    for (let step = 1; step <= 8; step++) {
      await move((dx * step) / 8);
    }
  });

/**
 * Presses until `shown` appears, then lets go. Headless Chromium has no long press and can make a
 * click of it, which a phone doesn't, so a click that comes with the release is kept from the app.
 */
export async function longPress(target: Locator, shown: Locator) {
  const page = target.page();
  const swallow = (on: boolean) =>
    page.evaluate((on) => {
      const w = window as unknown as { swallow: (event: Event) => void };
      w.swallow ??= (event) => event.stopImmediatePropagation();
      window[on ? 'addEventListener' : 'removeEventListener']('click', w.swallow, true);
    }, on);
  await finger(target, async () => {
    await expect(shown).toBeVisible();
    await swallow(true);
  });
  await page.waitForTimeout(100);
  await swallow(false);
}

/** Settings, from the account bar or the phone's You tab, at one of its sections. */
export async function openSettings(page: Page, section: string) {
  await backToList(page);
  await page.getByRole('button', { name: /^(Settings|You)$/ }).filter({ visible: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: section }).click();
}
