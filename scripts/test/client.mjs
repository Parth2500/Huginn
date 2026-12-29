// The people in backup-test.sh: node client.mjs <state file> before | after | restored
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { io } = createRequire(new URL('../../api/package.json', import.meta.url))('socket.io-client');
const base = 'http://localhost:3900';
const [, , stateFile, step] = process.argv;

const post = (path, body, cookie = '', method = 'POST') =>
  fetch(`${base}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

async function signIn(email) {
  const response = await post('/auth/login', { email, password: 'Secret#123' });
  assert.ok(response.ok, `sign in: ${response.status}`);
  return {
    cookie: response.headers.getSetCookie()[0].split(';')[0],
    id: (await response.json()).Id,
  };
}

async function connect(cookie) {
  const socket = io(base, { extraHeaders: { cookie }, transports: ['websocket'] });
  const hello = await new Promise((resolve, reject) => {
    socket.once('hello', resolve);
    socket.once('unauthorized', () => reject(new Error('signed out')));
    setTimeout(() => reject(new Error('no hello')), 10_000).unref();
  });
  const ask = async (event, data = {}) => {
    const reply = await socket.timeout(5000).emitWithAck(event, data);
    assert.equal(reply.ok, true, `${event}: ${reply.error}`);
    return reply;
  };
  return { ask, hello, close: () => socket.close() };
}

const bytes = () => randomBytes(60).toString('base64');
const send = (c, to, text) =>
  c.ask('message.send', { clientMessageId: randomUUID(), text, ...to });

// The API has just been started.
for (let tries = 0; ; tries++) {
  try {
    await fetch(`${base}/api/auth/providers`);
    break;
  } catch (error) {
    if (tries === 30) throw error;
    await new Promise((r) => setTimeout(r, 500));
  }
}

if (step === 'before') {
  for (const username of ['odin', 'frigg']) {
    const email = `${username}@backup.test`;
    const made = await post('/auth/register', { email, username, password: 'Secret#123' });
    assert.equal(made.status, 201);
  }
  const odin = await signIn('odin@backup.test');
  const frigg = await signIn('frigg@backup.test');
  const photo = new FormData();
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  photo.append('avatar', new Blob([Buffer.from(png, 'base64')], { type: 'image/png' }), 'a.png');
  const uploaded = await fetch(`${base}/api/users/me/avatar`, {
    method: 'POST',
    headers: { cookie: odin.cookie },
    body: photo,
  });
  assert.ok(uploaded.ok, await uploaded.text());
  const c = await connect(odin.cookie);
  const { chatId } = await send(c, { toUserId: frigg.id }, 'Memory flies out — ᚺᚢᚷᛁᚾᚾ 🐦‍⬛');
  await send(c, { chatId }, "It's back; \\n 'quoted'");
  const { messages } = await c.ask('messages.page', { chatId });
  // An encrypted chat (Notes to self), as far as the server can tell, and a one-time key.
  const secret = randomBytes(32).toString('base64url');
  assert.ok((await post('/encryption/device', { secret }, odin.cookie, 'PUT')).ok);
  const packages = [bytes()];
  assert.ok((await post('/encryption/key-packages', { packages }, odin.cookie)).ok);
  const { chat } = await c.ask('mls.create', {
    toUserId: odin.id,
    groupId: randomUUID(),
    deviceIds: [],
    groupInfo: bytes(),
  });
  await c.ask('message.send', {
    clientMessageId: randomUUID(),
    chatId: chat.id,
    ciphertext: bytes(),
    epoch: 1,
  });
  c.close();
  writeFileSync(stateFile, JSON.stringify({ odin, chatId, messages }));
} else if (step === 'after') {
  const state = JSON.parse(readFileSync(stateFile));
  const c = await connect(state.odin.cookie);
  await send(c, { chatId: state.chatId }, 'Written after the backup');
  await c.ask('message.delete', { messageIds: [state.messages[0].id], scope: 'all' });
  c.close();
  // How far this device had got before the restore.
  const again = await connect(state.odin.cookie);
  state.seq = again.hello.seq;
  again.close();
  writeFileSync(stateFile, JSON.stringify(state));
} else if (step === 'restored') {
  const state = JSON.parse(readFileSync(stateFile));
  // Still signed in, and told to start over: its last update is newer than the backup.
  const c = await connect(state.odin.cookie);
  assert.equal((await c.ask('sync', { sinceSeq: state.seq })).reset, true);
  const { messages } = await c.ask('messages.page', { chatId: state.chatId });
  assert.deepEqual(messages, state.messages);
  // And the chat goes on: new updates reach a device that has caught up.
  const { hello } = await connect(state.odin.cookie).then((x) => (x.close(), x));
  await send(c, { chatId: state.chatId }, 'Life goes on');
  const { updates, reset } = await c.ask('sync', { sinceSeq: hello.seq });
  assert.equal(reset, false);
  assert.equal(updates.at(-1).data.message.text, 'Life goes on');
  c.close();
} else {
  throw new Error(`unknown step ${step}`);
}
