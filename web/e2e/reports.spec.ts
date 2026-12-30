import { Page, expect, test } from '@playwright/test';
import { DESKTOP, Person, backToList, befriend, bubble, join, longPress, openApp, register, say, sendTo } from './helpers';

/** Reporting messages, people and groups, and the moderators' list (product-spec.md §5.3). */

const dialog = (page: Page) => page.getByRole('dialog').filter({ hasText: /The moderators of this server/ });
const send = (page: Page) => dialog(page).getByRole('button', { name: 'Send report' });
const reason = (page: Page, name: string) => dialog(page).getByRole('radio', { name });

/** A moderator, looking at the open reports. */
async function moderator(browser: Parameters<typeof register>[0]) {
  const { username } = await register(browser, 'mod');
  expect((await fetch(`http://localhost:3001/moderator/${username}`, { method: 'POST' })).ok).toBe(true);
  const page = await openApp(browser, username, DESKTOP);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /^Reports/ }).click();
  return page;
}
const about = (page: Page, person: Person) => page.locator('.report', { hasText: `@${person.username}` });

test('a message is reported from its menu, and a moderator handles it', async ({ browser }) => {
  const me = await join(browser, 'rita');
  const pest = await join(browser, 'pest', DESKTOP);
  await befriend(me, pest);
  await say(pest.page, me.username, 'cheap coins, act now');

  const line = me.page.locator('.msg', { has: bubble(me.page, 'cheap coins') });
  // A phone has no ⋯ button: there it's in the bar for selected messages.
  const phone = test.info().project.name === 'phone';
  const bar = me.page.getByRole('toolbar', { name: 'Actions for selected messages' });
  if (phone) {
    await longPress(bubble(me.page, 'cheap coins'), bar);
    await bar.getByRole('button', { name: 'Report' }).click();
    await expect(bar).toHaveCount(0);
  } else {
    await line.hover();
    await line.getByRole('button', { name: 'More actions' }).click();
    await me.page.getByRole('menuitem', { name: 'Report…' }).click();
  }
  await expect(dialog(me.page)).toContainText('cheap coins, act now');
  await expect(dialog(me.page)).toContainText(`@${pest.username} isn't told.`);
  await send(me.page).click();
  await expect(dialog(me.page).getByRole('alert')).toHaveText("Choose what's wrong first.");
  await reason(me.page, 'Spam or a scam').check();
  await dialog(me.page).getByLabel('Details (optional)').fill('Every day');
  await send(me.page).click();
  await expect(me.page.getByText('Report sent.')).toBeVisible();
  await expect(dialog(me.page)).toHaveCount(0);

  // Your own messages have no Report.
  const own = me.page.locator('.msg.own').last();
  if (phone) {
    await longPress(own.locator('.bubble'), bar);
    await expect(bar.getByRole('button', { name: 'Delete' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Report' })).toHaveCount(0);
  } else {
    await expect(line.getByRole('button', { name: 'More actions' })).toBeFocused();
    await own.hover();
    await own.getByRole('button', { name: 'More actions' }).click();
    await expect(me.page.getByRole('menuitem', { name: /Delete/ })).toBeVisible();
    await expect(me.page.getByRole('menuitem', { name: 'Report…' })).toHaveCount(0);
  }

  const mod = await moderator(browser);
  const report = about(mod, pest);
  await expect(report).toContainText('Spam or a scam');
  await expect(report).toContainText(`from @${me.username}`);
  await expect(report).toContainText('Every day');
  await expect(report.locator('blockquote')).toHaveText('cheap coins, act now');
  await report.getByRole('button', { name: /^Mark as handled/ }).click();
  await expect(report).toHaveCount(0);
  await mod.getByRole('button', { name: 'Closed', exact: true }).click();
  await expect(report).toContainText('Handled by');
});

test('a stranger is reported from their profile with what they wrote, and blocked', async ({ browser }) => {
  const me = await join(browser, 'sue');
  const pest = await join(browser, 'creep', DESKTOP);
  await sendTo(pest, me, 'first line');
  await say(pest.page, me.username, 'second line');

  await me.page.getByRole('button', { name: /^Message requests, / }).click();
  await me.page.locator('app-request-list').getByText(pest.username).first().click();
  await me.page.getByRole('button', { name: `View profile of ${pest.username}` }).first().click();
  await me.page.getByRole('button', { name: `Report @${pest.username}…` }).click();
  await expect(dialog(me.page).getByRole('checkbox', { name: 'Include their last 2 messages to you' })).toBeChecked();
  await reason(me.page, 'Harassment or threats').check();
  await dialog(me.page).getByRole('checkbox', { name: `Also block @${pest.username}` }).check();

  // Offline, nothing is lost: it says so, and works once you're back.
  await me.page.route('**/api/reports', (route) => route.abort());
  await send(me.page).click();
  await expect(dialog(me.page).getByRole('alert')).toContainText("Couldn't reach the server.");
  await me.page.unroute('**/api/reports');
  await send(me.page).click();
  await expect(me.page.getByText(`Report sent. You blocked @${pest.username}.`)).toBeVisible();

  const mod = await moderator(browser);
  await expect(about(mod, pest).locator('blockquote')).toHaveText(['first line', 'second line']);
});

test('a member reports a group, and people who are no moderators see no reports', async ({ browser }) => {
  const me = await join(browser, 'tia');
  const owner = await join(browser, 'own', DESKTOP);
  await befriend(owner, me);
  const title = `Coins ${owner.username}`;
  const other = await join(browser, 'oth', DESKTOP);
  await befriend(owner, other);
  await owner.page.evaluate(
    async ({ names, title }) => {
      const dashboard = (window as any).ng.getComponent(document.querySelector('app-dashboard'));
      const members = dashboard.people().filter((user: any) => names.includes(user.username));
      await dashboard.chatService.createGroup({ title, memberIds: members.map((user: any) => user.Id) });
    },
    { names: [me.username, other.username], title },
  );
  await backToList(me.page);
  await me.page.locator('app-chat-list').getByText(title).first().click();
  await me.page.getByRole('button', { name: `Group info for ${title}` }).click();
  await me.page.getByRole('button', { name: 'Report group…' }).click();
  await reason(me.page, 'Something else').check();
  await send(me.page).click();
  await expect(me.page.getByText('Report sent.')).toBeVisible();
  await me.page.keyboard.press('Escape');

  const mod = await moderator(browser);
  await expect(mod.locator('.report', { hasText: title })).toContainText('Something else');

  await other.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(other.page.getByRole('button', { name: 'Account' })).toBeVisible();
  await expect(other.page.getByRole('button', { name: /^Reports/ })).toHaveCount(0);
});
