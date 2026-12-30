// Runs the built API (`cd ../api && pnpm run build`) on an empty database, recreated every time,
// so the browser tests never touch development data. Override with E2E_DATABASE_URL.
//
// The API is a child process, so that restart.spec.ts can kill it and start it again on the same
// data: POST /stop and POST /start on port 3001, or POST /start?encrypted for encrypted chats.
// POST /moderator/<username> makes someone a moderator.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const api = fileURLToPath(new URL('../../api/', import.meta.url));
const require = createRequire(`${api}package.json`);
const { Client } = require('pg');

const url = new URL(
  process.env.E2E_DATABASE_URL ?? 'postgres://huginn:huginn@localhost:35000/huginn_e2e',
);
const name = url.pathname.slice(1);
if (!name.endsWith('_e2e')) {
  throw new Error(`Refusing to recreate "${name}": the test database's name must end in _e2e.`);
}
const admin = new Client({
  connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString(),
});
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
await admin.query(`CREATE DATABASE "${name}"`);
await admin.end();

let child;
let stopping = false;

function start(env = {}) {
  stopping = false;
  child = spawn(process.execPath, ['dist/main.js'], {
    cwd: api,
    // People go offline a minute after they leave; the last seen test can't wait that long.
    // And every test account comes from this machine's address.
    env: { PRESENCE_GRACE_MS: '2000', SIGN_UPS_PER_HOUR: '10000', ...process.env, ...env, DATABASE_URL: url.toString() },
    stdio: 'inherit',
  });
  // Nobody asked it to stop: fail the run instead of leaving every test to time out.
  child.once('exit', (code) => stopping || process.exit(code || 1));
}

/** Killed outright, as in a crash. */
async function stop() {
  if (!stopping) {
    stopping = true;
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
}

start();
createServer(async ({ method, url: path }, response) => {
  if (method === 'POST' && path === '/stop') {
    await stop();
  } else if (method === 'POST' && path.startsWith('/start')) {
    if (stopping) {
      start(path.endsWith('?encrypted') ? { ENCRYPTED_CHATS: 'true' } : {});
    }
  } else if (method === 'POST' && path.startsWith('/moderator/')) {
    // As `node dist/moderators.js add <username>` does.
    const db = new Client({ connectionString: url.toString() });
    await db.connect();
    await db.query('INSERT INTO moderator SELECT "Id" FROM "user" WHERE "usernameKey" = $1', [
      path.slice('/moderator/'.length).toLowerCase(),
    ]);
    await db.end();
  } else {
    response.statusCode = 404;
  }
  response.end();
}).listen(3001, '127.0.0.1');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await stop();
    process.exit();
  });
}
