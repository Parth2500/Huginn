import { Browser, Page, expect, test } from '@playwright/test';
import {
  Account,
  DESKTOP,
  Person,
  ask,
  backToList,
  bubble,
  chatRow,
  composer,
  befriend,
  join,
  longPress,
  openApp,
  openChatWith,
  register,
  reload,
  say,
  sendTo,
  swipe,
} from './helpers';

/** The chat list (product-spec.md §1), its selection mode (§1.8) and Notes to self (§2.2). */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const rows = (page: Page) => page.locator('.room-list .row .room .name');
const pinned = (page: Page) => page.getByRole('list', { name: 'Pinned chats' }).locator('.name');
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Actions for selected chats' });

/** Me, with a chat with each of these people; the last one is on top. */
async function withChats(browser: Browser, name: string, others: string[]): Promise<[Person, ...Account[]]> {
  const me = await join(browser, name);
  const people: Account[] = [];
  for (const other of others) {
    const person = await register(browser, other);
    await sendTo(me, person, `hi ${other}`);
    await backToList(me.page);
    people.push(person);
  }
  return [me, ...people];
}

async function choose(page: Page, person: Account, item: string | RegExp) {
  await chatRow(page, person).click({ button: 'right' });
  await page.getByRole('menuitem', { name: item }).click();
}

test.describe('the row menu', () => {
  test.skip(({ viewport }) => viewport!.width < 768, 'Phones swipe and select instead, tested below.');

  test('pins stay on top in the order you choose', async ({ browser }) => {
    const [me, ann, bob, cat] = await withChats(browser, 'pia', ['ann', 'bob', 'cat']);
    await expect(rows(me.page)).toHaveText([cat.username, bob.username, ann.username]);
    await choose(me.page, ann, 'Pin chat');
    await expect(pinned(me.page)).toHaveText([ann.username]);
    await choose(me.page, bob, 'Pin chat');
    await expect(pinned(me.page)).toHaveCount(2);
    const [first, second] = await pinned(me.page).allInnerTexts();

    await choose(me.page, first === ann.username ? ann : bob, 'Move down');
    await expect(rows(me.page)).toHaveText([second, first, cat.username]);
    await reload(me.page);
    await expect(rows(me.page)).toHaveText([second, first, cat.username]);

    await choose(me.page, ann, 'Unpin chat');
    await expect(pinned(me.page)).toHaveText([bob.username]);
  });

  test('pins can be dragged into another order', async ({ browser }) => {
    test.skip(test.info().project.name === 'phone', 'Dragging needs a mouse.');
    const [me, ann, bob] = await withChats(browser, 'dee', ['ann', 'bob']);
    await choose(me.page, ann, 'Pin chat');
    await choose(me.page, bob, 'Pin chat');
    await expect(me.page.locator('.pinned .cdk-drag')).toHaveCount(2);
    const [first, second] = await pinned(me.page).allInnerTexts();

    const from = (await pinned(me.page).first().boundingBox())!;
    const to = (await pinned(me.page).last().boundingBox())!;
    await me.page.mouse.move(from.x + 20, from.y + 5);
    await me.page.mouse.down();
    await me.page.mouse.move(from.x + 20, from.y + 25, { steps: 4 });
    await me.page.mouse.move(to.x + 20, to.y + to.height, { steps: 8 });
    await me.page.mouse.up();
    await expect(pinned(me.page)).toHaveText([second, first]);
    await reload(me.page);
    await expect(pinned(me.page)).toHaveText([second, first]);
  });

  test('an archived chat can be undone, and stays archived when a message arrives', async ({ browser }) => {
    const me = await join(browser, 'ray');
    const friend = await join(browser, 'sue', DESKTOP);
    await befriend(me, friend);
    await reload(me.page); // nothing open
    await choose(me.page, friend, 'Archive chat');
    await expect(chatRow(me.page, friend)).toHaveCount(0);
    await button(me.page, 'Undo').click();
    await expect(chatRow(me.page, friend)).toBeVisible();

    await choose(me.page, friend, 'Archive chat');
    await say(friend.page, me.username, 'still there?');
    await button(me.page, 'Archived, 1 chats, 1 unread').click();
    await expect(me.page.getByRole('heading', { name: 'Archived' })).toBeVisible();
    await expect(chatRow(me.page, friend)).toHaveAccessibleName(`${friend.username}, 1 unread`);
    await choose(me.page, friend, 'Unarchive');
    await expect(me.page.getByText('No archived chats')).toBeVisible();
    await button(me.page, 'Back to chats').click();
    await expect(chatRow(me.page, friend)).toBeVisible();
  });

  test('mute and mark as unread show on the row, and the filters follow', async ({ browser }) => {
    const [me, ann, bob] = await withChats(browser, 'tia', ['ann', 'bob']);
    await chatRow(me.page, ann).click({ button: 'right' });
    await me.page.getByRole('menuitem', { name: 'Mute notifications' }).click();
    await me.page.getByRole('group', { name: 'Mute for' }).getByRole('menuitem').first().click();
    await expect(chatRow(me.page, ann)).toHaveAccessibleName(`${ann.username}, muted`);
    await choose(me.page, ann, /^Unmute/);
    await expect(chatRow(me.page, ann)).toHaveAccessibleName(ann.username);

    await choose(me.page, ann, 'Mark as unread');
    await expect(chatRow(me.page, ann)).toHaveAccessibleName(`${ann.username}, marked unread`);
    // The open chat would stay in the Unread list.
    await reload(me.page);
    await button(me.page, 'Unread').click();
    await expect(rows(me.page)).toHaveText([ann.username]);
    await choose(me.page, ann, 'Mark as read');
    await expect(me.page.getByText('No unread chats')).toBeVisible();
    await button(me.page, 'Groups').click();
    await expect(me.page.getByText('No groups yet')).toBeVisible();
    await button(me.page, 'All').click();
    await expect(rows(me.page)).toHaveText([bob.username, ann.username]);
  });

  test('clearing empties a chat and deleting removes it, only for me, after asking', async ({ browser }) => {
    const me = await join(browser, 'uri');
    const friend = await join(browser, 'val', DESKTOP);
    await befriend(me, friend);
    const dialog = me.page.getByRole('dialog', { name: /\?$/ });

    await choose(me.page, friend, 'Clear chat…');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(bubble(me.page, 'hello')).toBeVisible();
    await choose(me.page, friend, 'Clear chat…');
    await dialog.getByRole('button', { name: 'Clear chat' }).click();
    await expect(bubble(me.page, 'hello')).toHaveCount(0);
    await expect(chatRow(me.page, friend)).toBeVisible();

    await choose(me.page, friend, 'Delete chat…');
    await dialog.getByRole('button', { name: 'Delete chat' }).click();
    await expect(chatRow(me.page, friend)).toHaveCount(0);
    await expect(bubble(friend.page, 'hello')).toBeVisible();

    // A new message brings the chat back, without its past.
    await say(friend.page, me.username, 'one more thing');
    await chatRow(me.page, friend).click();
    await expect(bubble(me.page, 'one more thing')).toBeVisible();
    await expect(bubble(me.page, 'hello')).toHaveCount(0);
  });
});

test('choosing several chats archives them together, and Undo brings them all back', async ({ browser }) => {
  const [me, ann, bob, cat] = await withChats(browser, 'wes', ['ann', 'bob', 'cat']);
  await button(me.page, 'Select chats').click();
  await chatRow(me.page, ann).click();
  await chatRow(me.page, cat).click();
  await expect(me.page.getByRole('heading', { name: '2 selected' })).toBeVisible();
  await expect(chatRow(me.page, bob)).toHaveAttribute('aria-pressed', 'false');
  await toolbar(me.page).getByRole('button', { name: 'Archive' }).click();
  await expect(rows(me.page)).toHaveText([bob.username]);
  await expect(toolbar(me.page)).toHaveCount(0);
  await button(me.page, 'Undo').click();
  await expect(rows(me.page)).toHaveText([cat.username, bob.username, ann.username]);

  await button(me.page, 'Select chats').click();
  await chatRow(me.page, ann).click();
  await chatRow(me.page, bob).click();
  await toolbar(me.page).getByRole('button', { name: 'Delete' }).click();
  await me.page.getByRole('dialog', { name: 'Delete 2 chats?' }).getByRole('button', { name: 'Delete chats' }).click();
  await expect(rows(me.page)).toHaveText([cat.username]);
});

test('a range is chosen from the keyboard, and Esc lets go of it', async ({ browser }, info) => {
  test.skip(info.project.name === 'phone', 'Needs a keyboard.');
  const [me, ann, bob, cat] = await withChats(browser, 'xan', ['ann', 'bob', 'cat']);
  await chatRow(me.page, cat).click({ modifiers: ['Control'] });
  await expect(me.page.getByRole('heading', { name: '1 selected' })).toBeVisible();
  await chatRow(me.page, cat).focus();
  await me.page.keyboard.press('Shift+ArrowDown');
  await me.page.keyboard.press('Shift+ArrowDown');
  for (const person of [ann, bob, cat]) {
    await expect(chatRow(me.page, person)).toHaveAttribute('aria-pressed', 'true');
  }
  await me.page.keyboard.press('Space');
  await expect(chatRow(me.page, ann)).toHaveAttribute('aria-pressed', 'false');
  await me.page.keyboard.press('Escape');
  await expect(toolbar(me.page)).toHaveCount(0);
  await expect(button(me.page, 'Select chats')).toBeVisible();
});

test('five chats can be pinned; for a sixth, Pin says why it is off', async ({ browser }) => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => `${letter}pin`);
  const [me, ...people] = await withChats(browser, 'yan', names);
  await button(me.page, 'Select chats').click();
  for (const person of people) {
    await chatRow(me.page, person).click();
  }
  const pin = toolbar(me.page).getByRole('button', { name: 'Pin' });
  await expect(pin).toBeDisabled();
  await expect(pin).toHaveAccessibleDescription('Pin: limit of 5 reached');
  await chatRow(me.page, people[5]).click();
  await pin.click();
  await expect(pinned(me.page)).toHaveCount(5);
  await expect(rows(me.page).last()).toHaveText(people[5].username);
});

test('on a phone, a swipe archives or uncovers Pin and Mute, and a long press selects', async ({ browser }, info) => {
  test.skip(info.project.name !== 'phone', 'Touch only.');
  const [me, ann, bob] = await withChats(browser, 'zed', ['ann', 'bob']);
  await swipe(chatRow(me.page, ann), 160);
  await button(me.page, 'Pin').click();
  await expect(pinned(me.page)).toHaveText([ann.username]);
  await swipe(chatRow(me.page, bob), 160);
  await button(me.page, 'Mute').click();
  await expect(chatRow(me.page, bob)).toHaveAccessibleName(`${bob.username}, muted`);

  await swipe(chatRow(me.page, bob), -140);
  await expect(rows(me.page)).toHaveText([ann.username]);
  await expect(button(me.page, 'Archived, 1 chats')).toBeVisible();

  await longPress(chatRow(me.page, ann), toolbar(me.page));
  await expect(me.page.getByRole('heading', { name: '1 selected' })).toBeVisible();
});

test('Notes to self is found by search, pins itself, and has no ticks', async ({ browser }) => {
  const [me, ann] = await withChats(browser, 'moe', ['ann']);
  await me.page.getByRole('combobox', { name: 'Search people and chats' }).fill('notes');
  await me.page.getByRole('option', { name: /Notes to self/ }).click();
  await expect(me.page.getByText('Only you can see this.', { exact: false }).first()).toBeVisible();
  await say(me.page, 'Notes to self', 'buy milk');
  await expect(me.page.locator('.msg .state')).toHaveCount(0);
  await backToList(me.page);
  await expect(pinned(me.page)).toHaveText(['Notes to self']);
  await expect(me.page.locator('.room-list .row .room').first()).toContainText('buy milk');

  await openChatWith(me.page, ann);
  await expect(composer(me.page, ann)).toBeVisible();
  await reload(me.page);
  await me.page.locator('.room-list .row .room', { hasText: 'Notes to self' }).click();
  await expect(bubble(me.page, 'buy milk')).toBeVisible();
});

test('older chats can still be loaded after a reload', async ({ browser }) => {
  const me = await join(browser, 'olaf');
  const friends = [await join(browser, 'pam', DESKTOP), await join(browser, 'quim', DESKTOP)];
  const ids: number[] = [];
  for (const { page } of friends) {
    const { request } = page.context();
    expect(await ask(request, 'settings.update', { groupAddPolicy: 'everyone' })).toMatchObject({ ok: true });
    ids.push((await (await request.get('/api/users/me')).json()).Id);
  }
  for (let i = 1; i <= 32; i++) {
    expect(await ask(me.page.context().request, 'group.create', { title: `Crew ${i}`, memberIds: ids })).toMatchObject({ ok: true });
  }
  // A device that signs in now gets the newest 30, and has only those after a reload.
  const page = await openApp(browser, me.username, DESKTOP);
  await expect(rows(page)).toHaveCount(30);
  await reload(page);
  await expect(rows(page)).toHaveCount(30);
  await button(page, 'Show older chats').click();
  await expect(rows(page)).toHaveCount(32);
  await expect(button(page, 'Show older chats')).toHaveCount(0);
});
