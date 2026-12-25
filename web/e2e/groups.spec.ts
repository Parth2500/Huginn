import { Browser, Page, expect, test } from '@playwright/test';
import { DESKTOP, Person, backToList, bubble, befriend, join, reload, say } from './helpers';

/** Groups (product-spec.md §4): creating one, running it, and leaving, between real browsers. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const groupRow = (page: Page, title: string) => page.locator('.room-list .row .room', { hasText: title });
const info = (page: Page) => page.getByRole('dialog', { name: 'Group info' });
const line = (page: Page, text: string) => page.locator('.system-line', { hasText: text });
const answer = (page: Page, name: string) => page.getByRole('dialog', { name: /\?$/ }).getByRole('button', { name });

async function pick(page: Page, person: Person) {
  await page.getByRole('combobox').and(page.getByPlaceholder('Search people by name or username')).fill(person.username);
  await page.getByRole('option', { name: new RegExp(person.username) }).click();
}

async function openInfo(page: Page, title: string) {
  await button(page, `Group info for ${title}`).click();
  await expect(info(page)).toBeVisible();
}

const closeInfo = (page: Page) => button(page, 'Close group info').click();

/** Me as the owner, with two members; all three have the group open. */
async function withGroup(browser: Browser, name: string, title: string) {
  const me = await join(browser, name);
  const ann = await join(browser, 'ann', DESKTOP);
  const bob = await join(browser, 'bob', DESKTOP);
  // Only people you know can be added to a group.
  await befriend(me, ann);
  await befriend(me, bob);
  await backToList(me.page);
  if (test.info().project.name === 'phone') {
    await button(me.page, 'New message').click();
    await me.page.locator('.compose').getByRole('button', { name: /^New group/ }).click();
  } else {
    await button(me.page, 'New group').click();
  }
  await pick(me.page, ann);
  await button(me.page, 'Next').click();
  await expect(me.page.getByText('Add one more person', { exact: false })).toBeVisible();
  await pick(me.page, bob);
  await button(me.page, 'Next').click();
  await me.page.getByLabel('Group name').fill(title);
  await button(me.page, 'Create group').click();
  await expect(line(me.page, `You created the group “${title}”`)).toBeVisible();
  for (const { page } of [ann, bob]) {
    await groupRow(page, title).click();
    await expect(line(page, `${me.username} created the group “${title}”`)).toBeVisible();
  }
  return { me, ann, bob };
}

test('a new group reaches everyone, with names on messages and reads per person', async ({ browser }) => {
  const { me, ann, bob } = await withGroup(browser, 'olga', 'Launch crew');
  const from = (page: Page) => bubble(page, 'ready when you are').getByRole('button', { name: ann.username });
  // One reads after the other: the server can miss the tick when two people read at the same moment.
  await reload(bob.page);
  await say(ann.page, 'Launch crew', 'ready when you are');
  await expect(from(me.page)).toBeVisible();
  await expect(groupRow(bob.page, 'Launch crew')).toHaveAccessibleName('Launch crew, 1 unread');
  await expect(ann.page.locator('.msg.own .state')).not.toHaveAttribute('title', 'Read');
  await groupRow(bob.page, 'Launch crew').click();
  await expect(from(bob.page)).toBeVisible();
  await expect(ann.page.locator('.msg.own .state')).toHaveAttribute('title', 'Read');
  await bubble(ann.page, 'ready when you are').hover();
  await button(ann.page, 'More actions').click();
  await ann.page.getByRole('menuitem', { name: 'Info' }).click();
  await expect(ann.page.getByRole('heading', { name: 'Read by 2 of 2' })).toBeVisible();
});

test('the owner renames the group, promotes and removes people, and everyone sees it', async ({ browser }) => {
  const { me, ann, bob } = await withGroup(browser, 'pam', 'Old name');
  await openInfo(me.page, 'Old name');
  await info(me.page).getByLabel('Name', { exact: true }).fill('New name');
  await info(me.page).getByLabel('Description').fill('What we do');
  await button(me.page, 'Save').click();
  await expect(line(ann.page, `${me.username} renamed the group to “New name”`)).toBeVisible();
  await expect(ann.page.locator('.room-head')).toContainText('What we do');
  await expect(groupRow(bob.page, 'New name')).toBeVisible();

  const member = (page: Page, person: Person) => info(page).getByRole('listitem').filter({ hasText: person.username });
  await member(me.page, ann).getByRole('button', { name: 'Make admin' }).click();
  await expect(line(ann.page, `${me.username} made you an admin`)).toBeVisible();

  // An admin can remove a member, but not the owner.
  await openInfo(ann.page, 'New name');
  await expect(member(ann.page, me)).toContainText('Owner');
  await expect(button(ann.page, `Remove ${me.username}`)).toHaveCount(0);
  await button(ann.page, `Remove ${bob.username}`).click();
  await answer(ann.page, 'Remove').click();
  await expect(member(ann.page, bob)).toHaveCount(0);
  await expect(bob.page.getByText('You were removed from this group.')).toBeVisible();
  await expect(bob.page.getByLabel('Message New name')).toHaveCount(0);

  // Added back, bob can write again.
  await button(me.page, 'Add members').click();
  await pick(me.page, bob);
  await button(me.page, 'Add 1 person').click();
  await expect(bob.page.getByLabel('Message New name')).toBeVisible();
  await say(bob.page, 'New name', 'back again');
  await closeInfo(me.page);
  await expect(bubble(me.page, 'back again')).toBeVisible();
});

test('when only admins can send, members get a notice instead of the composer', async ({ browser }) => {
  const { me, ann, bob } = await withGroup(browser, 'rob', 'Notices');
  await openInfo(me.page, 'Notices');
  await info(me.page).getByLabel('Who can send messages').selectOption('Only admins');
  await expect(ann.page.getByText('Only admins can send messages.')).toBeVisible();
  await expect(ann.page.getByLabel('Message Notices')).toHaveCount(0);
  await openInfo(ann.page, 'Notices');
  await expect(info(ann.page).getByLabel('Who can send messages')).toHaveCount(0);

  await info(me.page).getByRole('listitem').filter({ hasText: ann.username }).getByRole('button', { name: 'Make admin' }).click();
  await closeInfo(ann.page);
  await say(ann.page, 'Notices', 'now I can');
  await expect(bubble(bob.page, 'now I can')).toBeVisible();
  await expect(bob.page.getByText('Only admins can send messages.')).toBeVisible();
});

test('the owner hands the group over to leave it, then can delete their copy', async ({ browser }) => {
  const { me, ann, bob } = await withGroup(browser, 'sia', 'Book club');
  await openInfo(me.page, 'Book club');
  await button(me.page, 'Leave group…').click();
  await info(me.page).getByLabel("You're the owner. Choose who takes over before you leave.").selectOption(bob.username);
  await button(me.page, 'Leave and transfer').click();
  await expect(line(bob.page, `${me.username} made you the owner`)).toBeVisible();
  await expect(line(ann.page, `${me.username} left`)).toBeVisible();
  await closeInfo(me.page);
  await expect(me.page.getByText('You left this group.')).toBeVisible();

  await say(ann.page, 'Book club', 'who was that?');
  await expect(bubble(bob.page, 'who was that?')).toBeVisible();
  await expect(bubble(me.page, 'who was that?')).toHaveCount(0);

  await backToList(me.page);
  await button(me.page, 'Select chats').click();
  await groupRow(me.page, 'Book club').click();
  await me.page.getByRole('toolbar').getByRole('button', { name: 'Delete' }).click();
  await answer(me.page, 'Delete chat').click();
  await expect(groupRow(me.page, 'Book club')).toHaveCount(0);
});

test('deleting a group for everyone takes it from every list', async ({ browser }) => {
  const { me, ann, bob } = await withGroup(browser, 'tom', 'Short lived');
  await openInfo(ann.page, 'Short lived');
  await expect(button(ann.page, 'Delete group…')).toHaveCount(0);
  await openInfo(me.page, 'Short lived');
  await button(me.page, 'Delete group…').click();
  await answer(me.page, 'Delete group').click();
  for (const { page } of [me, ann, bob]) {
    await expect(groupRow(page, 'Short lived')).toHaveCount(0);
  }
});
