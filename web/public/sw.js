// Huginn's service worker (docs/huginn/architecture.md §8): shows notifications, whether they come
// from a Web Push (no tab open) or from a hidden tab, and opens the chat when one is clicked.

// One at a time, so two tabs reporting the same message can't both count it.
let queue = Promise.resolve();

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

/** One notification per chat: it replaces the last one and counts what piled up. */
async function show(notice) {
  const chatId = Number(notice.chatId) || 0;
  const tag = `chat-${chatId}`;
  const [shown] = await self.registration.getNotifications({ tag });
  const before = shown?.data;
  const count = before ? before.count + (before.messageId === notice.messageId ? 0 : 1) : 1;
  await self.registration.showNotification(notice.title || 'Huginn', {
    body: count > 1 ? `${count} new messages` : notice.body || 'New message',
    tag,
    renotify: true,
    silent: notice.silent ?? notice.sound === false,
    icon: 'icon-192.png',
    data: { chatId, messageId: notice.messageId, count },
  });
}

const enqueue = (task) => (queue = queue.then(task, task));

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let notice;
  try {
    notice = event.data.json();
  } catch {
    notice = {};
  }
  // A push must always show something, or the browser revokes the permission.
  event.waitUntil(
    enqueue(async () => {
      await show(notice);
      // No tab is open to keep the installed app's badge up to date, so the push brings the total.
      if (Number.isInteger(notice.unread)) {
        await self.navigator?.setAppBadge?.(notice.unread).catch(() => undefined);
      }
    }),
  );
});

// A hidden tab's `notify`. With any Huginn window visible, you can already see it (ux §5.3).
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'notify') {
    return;
  }
  event.waitUntil(
    enqueue(async () => {
      if (!(await windows()).some((w) => w.visibilityState === 'visible')) {
        await show({ ...event.data.notice, silent: true }); // the tab plays its own sound
      }
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = Number(event.notification.data?.chatId) || 0;
  event.waitUntil(
    windows().then(async ([open]) => {
      if (!open) {
        await self.clients.openWindow(chatId ? `/private/dashboard?chat=${chatId}` : '/');
        return;
      }
      await open.focus();
      open.postMessage({ type: 'open-chat', chatId });
    }),
  );
});
