import { expect, test } from '@playwright/test';

/** Starts the API again with encrypted chats switched on, once, for encrypted-chats.spec.ts. */
test('the API starts with encrypted chats on', async () => {
  for (const path of ['stop', 'start?encrypted']) {
    await fetch(`http://127.0.0.1:3001/${path}`, { method: 'POST' });
  }
  await expect.poll(() => fetch('http://127.0.0.1:3000/api/auth/session').then(() => true, () => false)).toBe(true);
});
