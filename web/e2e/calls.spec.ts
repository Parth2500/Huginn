import { Page, expect, test } from '@playwright/test';
import { DESKTOP, Person, befriend, join, openApp, openSettings, reload } from './helpers';

/** One-to-one audio calls between real browsers, with Chromium's beeping fake microphone. */

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const panel = (page: Page) => page.locator('app-call-panel section');

/** Keeps the page's connections and microphones where the test can look at them. */
async function watchVoice(page: Page) {
  await page.addInitScript(() => {
    const seen = { peers: [] as RTCPeerConnection[], tracks: [] as MediaStreamTrack[] };
    Object.assign(window, { seen });
    const Real = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Real {
      constructor(config?: RTCConfiguration) {
        super(config);
        seen.peers.push(this);
      }
    };
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      seen.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await reload(page);
}

/** How loud what this page hears has been, all told: grows only while there is sound. */
const heard = (page: Page) =>
  page.evaluate(async () => {
    const { peers } = (window as unknown as { seen: { peers: RTCPeerConnection[] } }).seen;
    let energy = 0;
    (await peers.at(-1)!.getStats()).forEach((report) => {
      if (report.type === 'inbound-rtp') energy = report.totalAudioEnergy ?? 0;
    });
    return energy;
  });

const openMicrophones = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { seen: { tracks: MediaStreamTrack[] } }).seen.tracks.filter((t) => t.readyState === 'live')
        .length,
  );

async function friends(browser: Parameters<typeof join>[0]): Promise<[Person, Person]> {
  const a = await join(browser, 'cal');
  const b = await join(browser, 'ria', DESKTOP);
  await befriend(a, b);
  for (const { page } of [a, b]) {
    await watchVoice(page);
  }
  await a.page.locator('.room-list .room').first().click();
  return [a, b];
}

test('a call rings everywhere, carries voice both ways, mutes, and leaves a line in the chat', async ({ browser }) => {
  const [a, b] = await friends(browser);
  const otherTab = await openApp(browser, b.username, DESKTOP);
  await watchVoice(otherTab);

  await button(a.page, 'Voice call').click();
  await expect(panel(a.page)).toContainText('Calling…');
  await expect(panel(otherTab)).toContainText('Incoming voice call');
  await expect(b.page).toHaveTitle(`${a.username} is calling`);
  await button(b.page, 'Answer').click();
  await expect(panel(otherTab)).toHaveCount(0);

  for (const { page } of [a, b]) {
    await expect(panel(page).getByRole('timer')).toBeVisible({ timeout: 15_000 });
    const before = await heard(page);
    await expect.poll(() => heard(page), { timeout: 15_000 }).toBeGreaterThan(before);
  }
  expect(await openMicrophones(otherTab)).toBe(0);

  await button(a.page, 'Mute').click();
  await expect(button(a.page, 'Mute')).toHaveAttribute('aria-pressed', 'true');
  await b.page.waitForTimeout(1500); // what was already on its way
  const muted = await heard(b.page);
  await b.page.waitForTimeout(2500);
  expect((await heard(b.page)) - muted).toBeLessThan(1e-6);

  await button(b.page, 'Hang up').click();
  await expect(panel(a.page)).toHaveCount(0);
  await expect(a.page.locator('.stream')).toContainText(/Call · 0:\d\d/);
  for (const { page } of [a, b]) {
    expect(await openMicrophones(page)).toBe(0);
  }
});

test('declining and cancelling end the ring on both sides', async ({ browser }) => {
  const [a, b] = await friends(browser);
  await button(a.page, 'Voice call').click();
  await button(b.page, 'Decline').click();
  await expect(panel(a.page)).toHaveCount(0);
  await expect(a.page.locator('.stream')).toContainText('Declined call');

  await button(a.page, 'Voice call').click();
  await expect(panel(b.page)).toBeVisible();
  await button(a.page, 'Cancel').click();
  await expect(panel(b.page)).toHaveCount(0);
  await expect(a.page.locator('.stream')).toContainText('Missed call');
  expect(await openMicrophones(a.page)).toBe(0);
});

test('closing the page hangs up', async ({ browser }) => {
  const [a, b] = await friends(browser);
  await button(a.page, 'Voice call').click();
  await button(b.page, 'Answer').click();
  await expect(panel(b.page).getByRole('timer')).toBeVisible({ timeout: 15_000 });
  await a.page.reload();
  await expect(panel(b.page)).toHaveCount(0);
});

test('when the relay can’t be asked for, the call fails instead of connecting straight', async ({ browser }) => {
  const [a, b] = await friends(browser);
  await a.page.routeWebSocket(/socket\.io/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const ask = /^42(\d+)\["call\.ice"/.exec(String(message));
      if (ask) {
        socket.send(`43${ask[1]}[{"ok":false,"error":"No such call."}]`);
      } else {
        server.send(message);
      }
    });
  });
  await reload(a.page);
  await a.page.locator('.room-list .room').first().click();
  await button(a.page, 'Voice call').click();
  await button(b.page, 'Answer').click();
  await expect(panel(a.page)).toContainText("Couldn't reach the server");
  expect(await a.page.evaluate(() => (window as unknown as { seen: { peers: unknown[] } }).seen.peers.length)).toBe(0);
  await expect(panel(b.page)).toHaveCount(0, { timeout: 10_000 });
});

test('the Calls tab lists calls, filters missed ones and calls back; New call lists your contacts', async ({ browser }) => {
  const [a, b] = await friends(browser);
  await b.page.locator('.room-list .room').first().click();
  await button(b.page, 'Voice call').click();
  await expect(panel(a.page)).toBeVisible();
  await button(b.page, 'Cancel').click();
  await expect(panel(a.page)).toHaveCount(0);

  const sections = (page: Page) => page.getByRole('navigation', { name: 'Sections' });
  const recent = (page: Page) => page.getByRole('list', { name: 'Recent calls' }).getByRole('listitem');
  // On a phone the bar hides behind an open chat; on a desktop there is no such arrow.
  const back = button(a.page, 'Back to chats');
  if (await back.isVisible()) {
    await back.click();
  }
  await sections(a.page).getByRole('button', { name: 'Calls' }).click();
  await expect(recent(a.page)).toHaveCount(1);
  await expect(recent(a.page)).toContainText('Missed · today at');
  await button(a.page, `Call ${b.username}`).click();
  await button(b.page, 'Decline').click();
  await expect(recent(a.page)).toHaveCount(2);
  await expect(recent(a.page).first()).toContainText('Outgoing');
  await button(a.page, 'Missed').click();
  await expect(recent(a.page)).toHaveCount(1);

  await button(a.page, 'New call').click();
  await a.page.getByRole('list', { name: 'People you can call' }).getByRole('button', { name: b.username }).click();
  await expect(panel(b.page)).toContainText('Incoming voice call');
  await button(a.page, 'Cancel').click();
  await expect(panel(b.page)).toHaveCount(0);
});

test('Who can call me set to Nobody refuses the call', async ({ browser }) => {
  const [a, b] = await friends(browser);
  await openSettings(b.page, 'Privacy');
  await b.page.getByRole('group', { name: 'Who can call me' }).getByRole('radio', { name: 'Nobody' }).click();
  await reload(b.page);
  await openSettings(b.page, 'Privacy');
  await expect(b.page.getByRole('group', { name: 'Who can call me' }).getByRole('radio', { name: 'Nobody' })).toBeChecked();
  await button(a.page, 'Voice call').click();
  await expect(a.page.getByText("Can't call this person.")).toBeVisible();
  await expect(panel(b.page)).toHaveCount(0);
});
