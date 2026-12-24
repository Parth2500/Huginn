// Runs the built API (`cd ../api && pnpm run build`) on an empty database, recreated every time,
// so the browser tests never touch development data. Override with E2E_DATABASE_URL.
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

process.env.DATABASE_URL = url.toString();
// People go offline a minute after they leave; the last seen test can't wait that long.
process.env.PRESENCE_GRACE_MS ??= '2000';
process.chdir(api);
require('./dist/main.js');
