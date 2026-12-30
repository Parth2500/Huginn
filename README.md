# Huginn

A private, real-time chat app: direct chats, groups, profiles, presence and typing, built to grow
into a full messenger with end-to-end encryption. Sign-in will come from
[Heimdall](https://github.com/Parth2500/heimdall-idp), a separate OIDC provider.

| Folder | What it is |
|---|---|
| `web/` | Angular 22 app (standalone components, signals) |
| `api/` | NestJS 12 API with Socket.IO and TypeORM on PostgreSQL |
| `docs/huginn/` | Product spec, UX design, architecture, roadmap and decisions |
| `docs/SCALING.md` | What breaks at a million users, with measurements |
| `PRODUCT.md`, `DESIGN.md` | Product context and the design system |

## Run it

You need Node 24 (`nvm use` reads `.nvmrc`) and Docker or Podman.

**Everything in containers:**

```
docker compose up
```

The app is at http://localhost:4200, the API at http://localhost:3000/api (Swagger at `/api`),
and pgAdmin at http://localhost:5050.

**Or run the API and app locally against a Postgres container:**

```
docker compose up -d postgres
cd api && pnpm install && DATABASE_URL=postgres://huginn:huginn@localhost:35000/huginn pnpm run start:dev
cd web && pnpm install && pnpm start          # proxies /api and /socket.io to http://localhost:3000 (override with API_URL)
```

On drives where file watching is unreliable (some external or network drives), add `--poll 1000`
to `pnpm start`, and set `TSC_WATCHFILE=DynamicPriorityPolling` for the API.

Sign-in uses an httpOnly session cookie, so the app, the API and the socket must share one origin.
The dev server proxies `/api` and `/socket.io`. In production, serve the app and route both
paths to the API from the same host. API settings for sessions:

| Variable | Default | Meaning |
|---|---|---|
| `APP_ORIGINS` | `http://localhost:4200` | Comma-separated origins the app is served from. Changes and sockets from any other site are refused. |
| `SIGN_UPS_PER_HOUR` | `20` | Sign-ups allowed from one network address. Attempts that fail, such as a taken username, count too. |
| `SESSION_COOKIE_SECURE` | `true` when `NODE_ENV=production` | Secure `__Host-` cookie. Set `false` only to serve over plain HTTP. |

### Web Push (optional)

Notifications reach a closed Huginn through Web Push when these are set in `api/.env`. Without
them, open tabs are still notified. Notifications need a secure context: use `localhost` or HTTPS,
not a LAN IP.

| Variable | Example |
|---|---|
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | from `cd api && pnpm run push:keys`. Keep the private key secret, and keep the pair: new keys void every subscription. |
| `VAPID_SUBJECT` | `mailto:you@example.com`: push services write here about problems |
| `PUSH_SERVICE_HOSTS` | optional: comma-separated host suffixes that replace the built-in list of browser push services |

### Android app

`android/` is a native app (Android 10 or newer). It needs JDK 21 and the Android SDK. It sends,
replies, edits and deletes, starts direct chats, and shows typing, online status and message info.
The chat list searches, filters, archives, pins, mutes, clears and deletes.
It creates and manages groups and shows people's profiles;
settings and sign-up are still done on the web. Options marked "later" aren't built yet.

```sh
cd android
./gradlew :app:assembleDebug     # app/build/outputs/apk/debug/
./gradlew :app:assembleRelease   # app/build/outputs/apk/release/
adb install -r app/build/outputs/apk/release/app-release.apk
```

A release build is signed only when `android/keystore.properties` exists, with `storeFile` (the
path to a PKCS12 key outside the repo, alias `huginn`) and `password`. Keep a copy of both
somewhere safe: without them no update can be installed over the app. A debug and a release build
are signed differently, so switching between them means uninstalling first.

For notifications, put your Firebase `google-services.json` in `android/app/` and set up the
server as below.

### Android notifications (optional)

The Android app is notified through Firebase Cloud Messaging when `FIREBASE_SERVICE_ACCOUNT` is
set: the service-account key file from the Firebase console, encoded with `base64 -w0`. Keep it
secret. Google can read the sender's name and message preview.

### Sign in with Heimdall (optional)

Huginn also offers "Continue with Heimdall" when these are set (in `api/.env`, which git ignores):

| Variable | Example |
|---|---|
| `HEIMDALL_ISSUER` | `https://acme.localhost:7200` |
| `HEIMDALL_CLIENT_ID` | `huginn` |
| `HEIMDALL_CLIENT_SECRET` | printed once by Heimdall's `seed-dev`; or use a key, below |
| `HEIMDALL_CLIENT_KEY_FILE` | optional: `.local/heimdall-client-key.pem`, for `private_key_jwt` instead of the secret |
| `HEIMDALL_REDIRECT_URI` | `http://localhost:4200/api/auth/heimdall/callback` |
| `HEIMDALL_POST_LOGOUT_REDIRECT_URI` | optional: `http://localhost:4200/public/login?signedOut=heimdall` (registered by `seed-dev`) |
| `HEIMDALL_CA_FILE` | development only: the ASP.NET dev certificate, from `dotnet dev-certs https --export-path .local/heimdall-dev-ca.pem --format PEM --no-password` (delete the `.key` file it also writes) |

To authenticate with a key instead of the secret (`private_key_jwt`), run
`cd api && pnpm run heimdall:client-key`. It writes an EC P-256 private key to
`.local/heimdall-client-key.pem` and prints the public JWK Set. Heimdall's operator registers that
set on the `huginn` client and sets its method to `private_key_jwt`; the secret then stops
working. The private key never leaves Huginn's server. Keep it readable only by the API's user
(a drive that ignores Unix permissions, such as NTFS, can't).

Start Heimdall as its README says (`seed-dev`, then `dotnet run --launch-profile https`). The
first visit to `https://acme.localhost:7200` shows a certificate warning; accept it.

## Test

```
cd api && pnpm test          # unit tests
cd api && pnpm run test:e2e  # API end-to-end tests against Postgres (see api/test/README.md)
cd web && pnpm test          # component tests (Vitest)
scripts/test/backup-test.sh  # backup and restore, in throwaway containers (build the API first)
```

Browser tests (Playwright) run the built API and the web app on ports 3000 and 4200 (3001 lets a test
restart the API), against a
`huginn_e2e` database they recreate every time (set `E2E_DATABASE_URL` to use another server). Stop
the development servers first:

```
docker compose up -d postgres
cd api && pnpm run build
cd web && pnpm exec playwright install chromium   # once
cd web && pnpm run e2e
```

## Hosting it

`docker-compose.prod.yml` runs the built app, the API and Postgres, listening on
`127.0.0.1:8080`. Copy `.env.prod.example` to `.env.prod`, fill it in, then:

```bash
podman compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Phones need HTTPS. On a home machine, [Tailscale Serve](https://tailscale.com/kb/1312/serve)
gives an address only your own devices can reach: `sudo tailscale serve --bg 8080`. Put that
address in `HUGINN_URL` and run the command above again. A domain later is the same step.

To start again after a reboot with rootless Podman:
`systemctl --user enable --now podman-restart.service` and `loginctl enable-linger`
(that service only restarts containers whose policy is `always`).

### Reports

People can report messages, profiles and groups. To choose who reads the reports (in
*Settings → Reports*), name a moderator:

```bash
podman compose -f docker-compose.prod.yml --env-file .env.prod exec api node dist/moderators.js add <username>
```

`remove <username>` takes it back, and without arguments it lists them.

### Backups

```bash
scripts/backup.sh                    # the database and the photos, to ~/huginn-backups/huginn-<time>/
scripts/restore.sh --check latest    # try the newest backup in a throwaway database
scripts/restore.sh latest            # replace the live data with it (asks first)
```

Huginn keeps running during a backup, and stops briefly during a restore. The newest 14
backups are kept (`KEEP=30 scripts/backup.sh` keeps 30). To back up every night, run it
once by hand, then add a line like this with `crontab -e` (rootless Podman needs the first setting):

```
0 4 * * * XDG_RUNTIME_DIR=/run/user/$(id -u) /path/to/Huginn/scripts/backup.sh >> ~/huginn-backups/backup.log 2>&1
```

- A backup contains everyone's messages and isn't encrypted. Only your user can read the folder.
- Copy backups to another machine too: one on the same disk is lost with it.
- `.env.prod` isn't included. Keep a copy: without its keys, push notifications have to be turned
  on again in every browser.
- To move to a new machine, start Huginn there first, then restore.
- A restore keeps the data it replaced as a database called `huginn_before_<time>`, and prints how
  to delete it. Sign-ins go back too: a device signed out since the backup is signed in again.

### Metrics

The hosted API serves [Prometheus](https://prometheus.io) metrics on
`http://127.0.0.1:9464/metrics`, for this machine only:
[what they are](docs/huginn/architecture.md#13-operations). Elsewhere they are off until
`METRICS_PORT` is set; `METRICS_HOST` (default `127.0.0.1`) is the address to listen on.

## Third-party code

The Android app includes [thinking-orbs](https://github.com/yogesharc/thinking-orbs) (MIT) for its
loading indicators. It comes from JitPack and is pinned by checksum in
`android/gradle/verification-metadata.xml`: after changing its version, update the checksums there.
