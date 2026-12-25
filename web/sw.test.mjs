// node --test: runs public/sw.js against a fake worker scope.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function worker(visibility = []) {
  const handlers = {};
  const shown = new Map();
  const opened = [];
  const badges = [];
  const self = {
    addEventListener: (type, handler) => (handlers[type] = handler),
    skipWaiting() {},
    navigator: { setAppBadge: async (count) => void badges.push(count) },
    clients: {
      matchAll: async () => visibility.map((visibilityState) => ({ visibilityState })),
      openWindow: async (url) => opened.push(url),
    },
    registration: {
      getNotifications: async ({ tag }) => (shown.has(tag) ? [shown.get(tag)] : []),
      showNotification: async (title, options) => shown.set(options.tag, { title, ...options }),
    },
  };
  new Function('self', readFileSync(new URL('public/sw.js', import.meta.url), 'utf8'))(self);
  const fire = async (type, event) => {
    let done;
    handlers[type]({ ...event, waitUntil: (p) => (done = p) });
    await done;
  };
  const push = (notice) => fire('push', { data: { json: () => notice } });
  return { shown, opened, badges, fire, push };
}

const notice = { chatId: 4, messageId: 1, title: 'Sam', body: 'hi', sound: true };

test('one notification per chat, counting new messages once each', async () => {
  const w = worker();
  await w.push(notice);
  await w.push(notice);
  assert.equal(w.shown.get('chat-4').body, 'hi');
  await w.push({ ...notice, messageId: 2 });
  assert.equal(w.shown.size, 1);
  assert.equal(w.shown.get('chat-4').body, '2 new messages');
});

test('previews off, and a push without data, still show something', async () => {
  const w = worker();
  await w.push({ ...notice, title: null, body: null, sound: false });
  assert.equal(w.shown.get('chat-4').body, 'New message');
  assert.equal(w.shown.get('chat-4').silent, true);
  await w.fire('push', { data: null });
  assert.equal(w.shown.get('chat-0').title, 'Huginn');
});

test('a push sets the app badge to your unread total; one without a total leaves it alone', async () => {
  const w = worker();
  await w.push({ ...notice, unread: 5 });
  await w.push({ ...notice, messageId: 2 });
  assert.deepEqual(w.badges, [5]);
});

test('a tab notice is dropped while a window is visible', async () => {
  for (const [visibility, expected] of [[['hidden', 'visible'], 0], [['hidden'], 1]]) {
    const w = worker(visibility);
    await w.fire('message', { data: { type: 'notify', notice } });
    assert.equal(w.shown.size, expected);
  }
});

test('clicking with no window open opens the chat', async () => {
  const w = worker();
  await w.fire('notificationclick', { notification: { close() {}, data: { chatId: 4 } } });
  assert.deepEqual(w.opened, ['/private/dashboard?chat=4']);
});
