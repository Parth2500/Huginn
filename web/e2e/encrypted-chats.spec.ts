import { Browser, Page, expect, test } from '@playwright/test';
import { Account, DESKTOP, PASSWORD, Person, ask, bubble, chatRow, chooseMore, composer, join, openApp, openChatWith, register, reload, requestsRow, say, sendTo, sent } from './helpers';

/**
 * Encrypted one-to-one chats and Notes to self, with real keys in real browsers. The switch is off
 * by default; encryption-on.setup.ts turns it on, after the other tests.
 */

/** The messages of the newest chat as the server has them. */
async function onServer(page: Page): Promise<{ text: string | null; ciphertext?: string | null; kind: string }[]> {
  const { chats } = await ask(page.request, 'chats.list', {});
  const { messages } = await ask(page.request, 'chat.open', { chatId: chats[0].id });
  return messages.filter((m: { kind: string }) => m.kind !== 'system');
}

/** Keys reach the server a moment after signing in; until then someone can only be written to plainly. */
async function withKeys(person: Person) {
  await expect
    .poll(
      () =>
        person.page.evaluate(async () => {
          const { name } = (await indexedDB.databases()).find((d) => d.name?.startsWith('huginn-'))!;
          const done = <T>(request: IDBRequest<T>) =>
            new Promise<T>((resolve, reject) => {
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
          const db = await done(indexedDB.open(name!));
          const keys = await done(db.transaction('kv').objectStore('kv').get('keys'));
          db.close();
          return !!keys?.value.deviceId;
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

async function newcomer(browser: Browser, name: string) {
  const person = await join(browser, name, DESKTOP);
  await withKeys(person);
  return person;
}

/** `a` writes first, `b` accepts. */
async function pair(browser: Browser): Promise<[Person, Person]> {
  const [a, b] = [await newcomer(browser, 'ada'), await newcomer(browser, 'bo')];
  await sendTo(a, b, 'first words');
  await requestsRow(b.page).click();
  await b.page.getByRole('button', { name: 'Show message' }).click();
  await expect(b.page.getByText('first words')).toBeVisible();
  await b.page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(composer(b.page, a)).toBeVisible();
  return [a, b];
}

const open = (page: Page, person: Account) => chatRow(page, person).click();
const unreadable = (page: Page) => page.locator('.bubble', { hasText: "Couldn't decrypt this message" });

test('two people talk, and the server never sees a word', async ({ browser }) => {
  const [a, b] = await pair(browser);
  await say(b.page, a.username, 'and an answer');
  await expect(bubble(a.page, 'and an answer')).toBeVisible();

  const stored = await onServer(a.page);
  expect(stored).toHaveLength(2);
  for (const message of stored) {
    expect(message.text).toBeNull();
    expect(message.ciphertext).toBeTruthy();
  }
  await expect(a.page.getByText('Not encrypted')).toHaveCount(0);
  // Reactions can't travel encrypted yet, so they aren't offered.
  await bubble(a.page, 'and an answer').hover();
  await expect(a.page.getByRole('button', { name: 'More actions' }).last()).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'React' })).toHaveCount(0);

  // A message can be decrypted only once, so what it said has to be on the device.
  for (const [me, other] of [[a, b], [b, a]] as const) {
    await reload(me.page);
    await expect(chatRow(me.page, other)).toContainText('and an answer');
    await open(me.page, other);
    await expect(bubble(me.page, 'first words')).toBeVisible();
    await expect(bubble(me.page, 'and an answer')).toBeVisible();
  }
  await say(a.page, b.username, 'still there after a reload');
  await expect(bubble(b.page, 'still there after a reload')).toBeVisible();
});

test('editing, replying and deleting', async ({ browser }) => {
  const [a, b] = await pair(browser);

  await say(b.page, a.username, 'a tpyo');
  await bubble(b.page, 'a tpyo').hover();
  await b.page.getByRole('button', { name: 'More actions' }).last().click();
  await b.page.getByRole('menuitem', { name: 'Edit' }).click();
  await composer(b.page, a).fill('a typo');
  await b.page.keyboard.press('Enter');
  for (const page of [a.page, b.page]) {
    await expect(bubble(page, 'a typo')).toContainText('edited');
    await expect(bubble(page, 'a tpyo')).toHaveCount(0);
  }

  await bubble(a.page, 'a typo').hover();
  await a.page.getByRole('button', { name: 'Reply', exact: true }).last().click();
  await say(a.page, b.username, 'no harm done');
  await expect(bubble(b.page, 'no harm done').locator('.quote')).toContainText('a typo');

  expect((await onServer(a.page)).every((m) => m.text === null)).toBe(true);
  expect(JSON.stringify(await onServer(a.page))).not.toContain('typo');
});

test('messages sent while someone is away are there when they come back', async ({ browser }) => {
  const [a, b] = await pair(browser);
  await b.page.goto('about:blank');
  for (const text of ['one', 'two', 'three']) {
    await say(a.page, b.username, `missed ${text}`);
  }
  await b.page.goto('/private/dashboard');
  await open(b.page, a);
  await expect(b.page.locator('.bubble', { hasText: 'missed' })).toContainText(['missed one', 'missed two', 'missed three']);
});

test('two tabs share the keys', async ({ browser }) => {
  const [a, b] = await pair(browser);
  const second = await b.page.context().newPage();
  await second.goto('/private/dashboard');
  await open(second, a);
  await expect(bubble(second, 'first words')).toBeVisible();

  await say(a.page, b.username, 'to both tabs');
  await expect(bubble(b.page, 'to both tabs')).toBeVisible();
  await expect(bubble(second, 'to both tabs')).toBeVisible();

  // Each one writes, so the keys go back and forth.
  await say(second, a.username, 'from the second tab');
  await say(b.page, a.username, 'from the first tab');
  await say(second, a.username, 'and the second again');
  for (const page of [a.page, b.page, second]) {
    for (const text of ['from the second tab', 'from the first tab', 'and the second again']) {
      await expect(bubble(page, text)).toBeVisible();
    }
    await expect(unreadable(page)).toHaveCount(0);
  }
  await second.close();
  await say(a.page, b.username, 'one tab left');
  await expect(bubble(b.page, 'one tab left')).toBeVisible();
});

test('a new device reads what comes after it, and says so about the rest', async ({ browser }) => {
  const [a, b] = await pair(browser);
  const laptop = await openApp(browser, b.username, DESKTOP);
  await open(laptop, a);
  await expect(unreadable(laptop)).toBeVisible();

  // Joining is a moment's work after signing in; wait for it, or the first message is lost to it.
  await expect(async () => {
    await say(a.page, b.username, `hello laptop ${Date.now()}`);
    await expect(laptop.locator('.bubble', { hasText: 'hello laptop' }).last()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await say(laptop, a.username, 'from the laptop');
  await expect(bubble(a.page, 'from the laptop')).toBeVisible();
  await expect(bubble(b.page, 'from the laptop')).toBeVisible();
});

test('a report carries what this browser decrypted, and only that', async ({ browser }) => {
  const [a, b] = await pair(browser);
  await say(b.page, a.username, 'cheap coins, act now');
  await bubble(a.page, 'cheap coins').hover();
  await a.page.getByRole('button', { name: 'More actions' }).last().click();
  await a.page.getByRole('menuitem', { name: 'Report…' }).click();
  const dialog = a.page.getByRole('dialog', { name: 'Report this message?' });
  await expect(dialog.locator('blockquote')).toHaveText('cheap coins, act now');
  await dialog.getByRole('radio', { name: 'Spam or a scam' }).check();
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(a.page.getByText('Report sent.')).toBeVisible();

  const mod = await join(browser, 'mod', DESKTOP);
  expect((await fetch(`http://localhost:3001/moderator/${mod.username}`, { method: 'POST' })).ok).toBe(true);
  await reload(mod.page);
  await mod.page.getByRole('button', { name: 'Settings' }).first().click();
  await mod.page.getByRole('button', { name: /^Reports/ }).click();
  const report = mod.page.locator('.report', { hasText: `@${b.username}` });
  await expect(report.locator('blockquote')).toHaveText('cheap coins, act now');
  await expect(report).toContainText("these words come from the reporter and can't be checked");

  // A device that came later has no words to send: not from the message, nor from the profile.
  const laptop = await openApp(browser, a.username, DESKTOP);
  await open(laptop, b);
  await unreadable(laptop).last().hover();
  await laptop.getByRole('button', { name: 'More actions' }).last().click();
  await expect(laptop.getByRole('menuitem', { name: 'Delete…' })).toBeVisible();
  await expect(laptop.getByRole('menuitem', { name: 'Report…' })).toHaveCount(0);
  await laptop.keyboard.press('Escape');
  await laptop.getByRole('button', { name: `View profile of ${b.username}` }).first().click();
  await laptop.getByRole('button', { name: `Report @${b.username}…` }).click();
  await expect(laptop.getByRole('dialog', { name: `Report @${b.username}?` })).toBeVisible();
  await expect(laptop.getByRole('checkbox', { name: /^Include their last/ })).toHaveCount(0);
});

test('saved messages show what this browser decrypted', async ({ browser }) => {
  const [a, b] = await pair(browser);
  await say(b.page, a.username, 'the door code is 4711');
  await bubble(a.page, 'the door code').hover();
  await a.page.getByRole('button', { name: 'More actions' }).last().click();
  await a.page.getByRole('menuitem', { name: 'Save', exact: true }).click();
  await expect(a.page.getByText('Message saved.')).toBeVisible();
  const saved = (page: Page) => page.getByRole('list', { name: 'Saved messages' }).getByRole('listitem');
  await chooseMore(a.page, 'Saved messages');
  await expect(saved(a.page)).toContainText('the door code is 4711');

  // A device that came later has the row, without words.
  const laptop = await openApp(browser, a.username, DESKTOP);
  await chooseMore(laptop, 'Saved messages');
  await expect(saved(laptop)).toContainText("Couldn't decrypt this message");
});

test('Notes to self are encrypted, and reach your other devices', async ({ browser }) => {
  const me = await newcomer(browser, 'cy');
  await openChatWith(me.page, { username: 'Notes to self' });
  await say(me.page, 'Notes to self', 'buy milk');
  expect((await onServer(me.page))[0].text).toBeNull();
  await reload(me.page);
  await me.page.locator('.room-list .row .room', { hasText: 'Notes to self' }).click();
  await expect(bubble(me.page, 'buy milk')).toBeVisible();
});

test('someone without keys can still be written to, and the chat says it is plain', async ({ browser }) => {
  const a = await newcomer(browser, 'di');
  // Signed up, but never opened the app.
  const username = `eve${Date.now().toString(36)}`;
  const context = await browser.newContext();
  await context.request.post('/api/auth/register', { data: { email: `${username}@e2e.test`, username, password: 'Secret#123' } });
  await context.close();

  await sendTo(a, { username }, 'can anyone read this?');
  await expect(a.page.getByText('Not encrypted')).toBeVisible();
  await sent(a.page, 'can anyone read this?');
  expect((await onServer(a.page))[0].text).toBe('can anyone read this?');
});

const members = (page: Page) => page.getByRole('dialog', { name: 'Group info' });
const pick = async (page: Page, who: Account) => {
  await page.getByRole('combobox', { name: 'Members' }).fill(who.username);
  await page.getByRole('option', { name: new RegExp(who.username) }).click();
};
const inGroup = (page: Page, title: string) => page.locator('.room-list .row .room', { hasText: title }).click();

test('a group: people join and leave, and only those in it can read', async ({ browser }) => {
  test.slow(); // four browsers with keys of their own
  const people = await Promise.all(['ann', 'ben', 'cat', 'dan'].map((name) => newcomer(browser, name)));
  const [ann, ben, cat, dan] = people;
  for (const { page } of [ben, cat, dan]) {
    await ask(page.request, 'settings.update', { groupAddPolicy: 'everyone' });
  }
  await ann.page.getByRole('button', { name: 'New group', exact: true }).click();
  await pick(ann.page, ben);
  await pick(ann.page, cat);
  await ann.page.getByRole('button', { name: 'Next', exact: true }).click();
  await ann.page.getByLabel('Group name').fill('Crew');
  await ann.page.getByRole('button', { name: 'Create group' }).click();
  await say(ann.page, 'Crew', 'hello crew');
  for (const { page } of [ben, cat]) {
    await inGroup(page, 'Crew');
    await expect(bubble(page, 'hello crew')).toBeVisible();
  }
  await say(ben.page, 'Crew', 'ben is here');
  await expect(bubble(cat.page, 'ben is here')).toBeVisible();
  expect((await onServer(ann.page)).map((m) => m.text)).toEqual([null, null]);
  await expect(ann.page.getByText('Not encrypted')).toHaveCount(0);

  // Dan joins while his browser is closed, and still reads what comes after.
  await dan.page.goto('about:blank');
  await ann.page.getByRole('button', { name: 'Group info for Crew' }).click();
  await members(ann.page).getByRole('button', { name: 'Add members' }).click();
  await members(ann.page).getByRole('combobox', { name: 'People to add' }).fill(dan.username);
  await ann.page.getByRole('option', { name: new RegExp(dan.username) }).click();
  await members(ann.page).getByRole('button', { name: 'Add 1 person' }).click();
  await expect(ann.page.locator('.system-line', { hasText: `You added ${dan.username}` })).toBeVisible();
  await ann.page.getByRole('button', { name: 'Close group info' }).click();
  await say(cat.page, 'Crew', 'welcome dan');
  await dan.page.goto('/private/dashboard');
  await inGroup(dan.page, 'Crew');
  await expect(bubble(dan.page, 'welcome dan')).toBeVisible();
  await say(dan.page, 'Crew', 'thanks');
  for (const { page } of [ann, ben, cat]) {
    await expect(bubble(page, 'thanks')).toBeVisible();
    await expect(unreadable(page)).toHaveCount(0);
  }

  // Ben leaves. The next message is made without him, and everyone else goes on.
  const { chats } = await ask(ben.page.request, 'chats.list', {});
  const id = chats[0].members.find((m: { username: string }) => m.username === ben.username).Id;
  expect(await ask(ben.page.request, 'group.leave', { chatId: chats[0].id })).toMatchObject({ ok: true });
  await expect(ben.page.getByText('You left this group.')).toBeVisible();
  await say(dan.page, 'Crew', 'without ben');
  await say(ann.page, 'Crew', 'and on we go');
  for (const { page } of [ann, cat, dan]) {
    await expect(bubble(page, 'without ben')).toBeVisible();
    await expect(bubble(page, 'and on we go')).toBeVisible();
  }
  await expect(bubble(ben.page, 'without ben')).toHaveCount(0);

  // He comes back, and reads what comes after that.
  expect(await ask(ann.page.request, 'group.add', { chatId: chats[0].id, userIds: [id] })).toMatchObject({ ok: true });
  await say(ann.page, 'Crew', 'ben is back');
  await expect(bubble(ben.page, 'ben is back')).toBeVisible();

  // Eve signed up a moment ago, for the invite link: her browser gets its keys on the way in.
  const invited = await ann.page.request.post(`/api/chats/${chats[0].id}/invites`, { data: {} });
  const { username } = await register(browser, 'eve');
  const context = await browser.newContext(DESKTOP);
  await context.request.post('/api/auth/login', { data: { email: `${username}@e2e.test`, password: PASSWORD } });
  const eve = await context.newPage();
  await eve.goto(`/join/${(await invited.json()).code}`);
  await eve.getByRole('button', { name: 'Join group' }).click();
  await expect(eve.locator('.system-line', { hasText: 'You joined with an invite link' })).toBeVisible();
  await say(ann.page, 'Crew', 'hello eve');
  await expect(bubble(eve, 'hello eve')).toBeVisible();
  await say(eve, 'Crew', 'hello all');
  await expect(bubble(dan.page, 'hello all')).toBeVisible();
});
