# Huginn architecture

How Huginn works underneath the features in [product-spec.md](product-spec.md). It starts
from what exists today (Angular 16 SPA, NestJS 9 API, Socket.IO, Postgres) and says what
changes, and in which phase. Scale concerns are in [../SCALING.md](../SCALING.md).

---

## 1. System context

```
                     ┌──────────────────────┐
                     │  Heimdall (OIDC IdP) │  sign-in, sessions, account recovery
                     └──────────▲───────────┘
                                │ OIDC code flow + PKCE (back channel)
┌────────────────────┐  HTTPS   │                      ┌────────────────────┐
│ Browser            │◄────────►│  Huginn API          │◄────►│ Postgres           │ users, chats, members,
│  Angular app       │  WSS     │  (NestJS, stateless) │      │ (primary + replicas)│ ciphertext, updates log
│  Service worker    │◄────────►│  REST + Socket.IO    │◄────►│ Redis              │ pub/sub, presence, rate limits,
│  IndexedDB store   │          │                      │      └────────────────────┘ hot caches
│  MLS (WASM)        │          └───────┬──────────────┘      ┌────────────────────┐
└─────────▲──────────┘                  │ jobs (queue)        │ Object storage     │ encrypted media blobs (Phase 3)
          │ Web Push                    ▼                     │ + CDN              │
┌─────────┴──────────┐          ┌──────────────────────┐      └────────────────────┘
│ Browser push       │◄─────────│ Push worker          │  sends Web Push (VAPID) with encrypted payloads
│ services (FCM etc.)│          └──────────────────────┘
└────────────────────┘
```

- **The API is stateless.** Socket.IO servers share events through the Redis adapter (Phase 5),
  so any server can reach any user.
- **The browser holds keys and decrypted content.** The server holds ciphertext and the
  metadata needed to deliver it.

---

## 2. Identity: Heimdall integration

Heimdall is the user's own OIDC provider (repo `Parth2500/heimdall-idp`, .NET 10), still in
development. Since 2026-10-21 Huginn offers **both** sign-in methods: its own email and password,
and "Continue with Heimdall". Both sit behind the `AuthProvider` interface, so neither the
sessions nor the rest of the app depend on which one signed someone in.

### 2.1 What Heimdall provides (as of 2026-10-19)

- **OAuth 2.1 and OIDC:**
  - authorization code with **PKCE S256** (required for every client)
  - refresh tokens with **rotation and family revocation on reuse**
  - `/userinfo` and `/revoke`, plus discovery and JWKS
- **Tokens:**
  - access tokens are RS256 JWTs that live **5 minutes**, with `kid` in the header
  - refresh tokens are opaque
  - the issuer `iss` is in the authorization response (RFC 9207)
- **Tenants:** each tenant is a **host name** with its own issuer, user pool, clients and
  signing keys. Huginn will be a client in a tenant, e.g. `https://huginn.<heimdall-domain>`.
- **Clients:**
  - *public* (PKCE only) or *confidential* (`client_secret_basic`)
  - exact-match `https` redirect URIs
  - **one audience per token**, picked with `resource` (RFC 8707)
- **Sign-in UI:** Heimdall's own Angular login, consent and account pages, with an SSO session
  cookie (`__Host-`, `SameSite=Lax`).
- **Sign-out (Heimdall #40, 2026-10-26):** RP-initiated logout (`end_session_endpoint`) and
  back-channel logout with `sid`.
- **Phase 2 (done 2026-10-28):** PAR (RFC 9126), DPoP, token introspection, `prompt=consent`,
  and `private_key_jwt` client authentication. Huginn uses PAR and can use `private_key_jwt`
  (below). It needs no DPoP or introspection, because it keeps no Heimdall token.
- **Not there yet:**
  - persisted consent (their Phase 3)

### 2.2 How Huginn connects (backend-for-frontend, built 2026-10-21)

- **Client:** Huginn's API is a **confidential client** in the tenant, with the
  `authorization_code` grant only, scopes `openid email`, and the redirect URI
  `<app origin>/api/auth/heimdall/callback`. Heimdall has no client registration API yet, so its
  `seed-dev` registers the `huginn` client and prints the secret once.
- **Client authentication** at `/par`, `/token` and `/revoke`: `client_secret_basic`, or
  `private_key_jwt` (RFC 7523) when `HEIMDALL_CLIENT_KEY_FILE` is set
  (`api/src/auth/client-key.ts`). With the key, Heimdall stores only the public key, so no shared
  secret can leak from either side. Each request gets a new assertion: `aud` is the issuer,
  never an endpoint URL, with a fresh `jti`, a 60-second `exp`, and `typ`
  `client-authentication+jwt`. The `kid` is the key's RFC 7638 thumbprint.
  `pnpm run heimdall:client-key` makes the key and prints the public JWK Set for Heimdall.
- **The flow** (`api/src/auth/heimdall-oidc.provider.ts`, built on `openid-client`):
  1. `GET /api/auth/heimdall/start` creates the PKCE verifier (S256), `state` and `nonce`. It keeps
     them in a 10-minute httpOnly cookie. When discovery lists a
     `pushed_authorization_request_endpoint`, it pushes these parameters to Heimdall (PAR, RFC
     9126), so the browser carries only a one-time `request_uri`. It then redirects to Heimdall
     `/authorize`.
  2. Heimdall shows its own sign-in page, then redirects to `/api/auth/heimdall/callback`.
  3. The callback checks `state` and the `iss` response parameter (RFC 9207), and exchanges the
     code at `/token`, authenticated as above. It checks the ID token against the tenant's
     JWKS: signature, `iss`, `aud`, `nonce` and expiry.
  4. It reads `email` from `/userinfo`, then decides the account (below).
- **No Heimdall tokens are kept.** Huginn needs Heimdall only to learn who someone is. After the
  callback, Huginn's own session cookie carries them, as with a password. So there's no refresh
  token, no `resource` audience and no serialised refresh. The earlier plan needed a Redis lock
  for those, because Heimdall revokes the whole family when a refresh token is reused.
- **Accounts** (`identities.service.ts`, table `user_identity (issuer, subject) → user`):
  - A known `(iss, sub)` signs in.
  - An unknown one gets a 30-minute sign-up ticket (`pending_signup`, cookie, SHA-256 stored)
    and the welcome page, where the person picks a username. The account then has **no email and
    no password**. The email Heimdall reported stays on `user_identity`, shown only to its owner.
  - **Accounts are never matched by email.** Heimdall's `email_verified` is always `false`, so
    matching would give anyone with someone's address their chats. Instead, a signed-in person
    links Heimdall from their profile (`?intent=link`), which proves both identities. An
    identity already linked to another account is refused.
  - Unlinking is allowed only while the account has a password, so nobody locks themselves out.
- **The Android app** (`app-handoff.ts`) signs in through the phone's browser, but the session must
  be the app's own. It opens `heimdall/start?app=<S256 challenge>` in a Custom Tab, and Heimdall
  always shows its account picker there. The callback then makes no session: it opens the app with
  an `intent://` link and a one-time code that lasts a minute. The link names Huginn's package, so
  other apps are not offered it. What remains: with Huginn not installed, an app sideloaded under
  that same package name could start a sign-in and, once someone picks an account, finish it. The app
  posts the code and its verifier to `POST /api/auth/heimdall/app` and gets the session cookie, or
  a sign-up ticket, in that answer. With `link: true` and a session, it links instead. The codes
  live in the API process. `heimdallApp` in `GET /api/auth/providers` says the server can do this.
- **Sign-out** ends Huginn's session, then sends the browser to Heimdall's `end_session_endpoint`
  with the ID token of that sign-in (`id_token_hint`). Heimdall ends its own session and comes
  back to `HEIMDALL_POST_LOGOUT_REDIRECT_URI`. A session from a sign-up kept no ID token, so
  Heimdall asks the person to confirm first. The session keeps the ID token and Heimdall's `sid`
  in `providerData`.
- **Back-channel logout:** `POST /api/auth/heimdall/backchannel-logout` (registered as Huginn's
  `backchannel_logout_uri`, on the API itself, not the dev proxy). When someone signs out of
  Heimdall from any app, Heimdall's server posts a `logout_token`. `LogoutTokenVerifier` checks the
  signature against the JWKS, `typ` `logout+jwt`, `iss`, `aud`, `iat`, `exp`, the logout event,
  no `nonce`, and a `jti` seen once. Then Huginn ends every session with that `sid` and its
  sockets. A bad token gets 400.
- **Development TLS:** Heimdall serves `https://acme.localhost:7200` with the ASP.NET
  development certificate, which is issued for `localhost`. `HEIMDALL_CA_FILE` pins that
  certificate for the API's requests, checked against the name in `HEIMDALL_TLS_NAME` (default
  `localhost`). `*.localhost` resolves to loopback. Certificate checks stay on. Browsers show a
  warning for `acme.localhost` once, as with Heimdall's own demo.

### 2.3 Sessions and the seam (milestone 0.5)

- `api/src/auth/` holds `LocalPasswordProvider` and `HeimdallOidcProvider`.
- **Sessions:** a random 32-byte token in an httpOnly, `SameSite=Lax` cookie
  (`__Host-huginn_session` when Secure). The `session` table stores its SHA-256, the user, the
  provider and `providerData`. Sessions end after 30 days unused or 90 days in all. HTTP requests
  and the Socket.IO handshake both read the cookie, so the app, API and socket share one origin.
  Sign-out deletes the session and disconnects its sockets.
- **Password guessing:** `POST /api/auth/login` answers 429 with `Retry-After` after 10 wrong
  passwords for one email or 50 from one address, within 15 minutes (`sign-in-limiter.ts`). The
  counts live in the API process, so they move to Redis when there is a second API server.
- **Cross-site requests:** non-GET requests and socket handshakes whose `Origin` isn't in
  `APP_ORIGINS`, or that say `Sec-Fetch-Site: cross-site`, are refused.
- **Heimdall-only later:** once Heimdall has registration and verified emails, local sign-up can
  close and the password route can go, with existing accounts linked by their owners first.

### 2.4 Asks for the Heimdall roadmap

- ~~RP-initiated logout, and back-channel logout~~ (done in Heimdall #40).
- Registration, email verification, and a real `email_verified` claim (today it's always
  `false`). Until then Huginn keeps its own sign-up, and links accounts only by the owner's action.
- A client registration API (today `seed-dev` creates Huginn's client).
- A stable `sub` per tenant user. Heimdall's user ids already provide it.

## 3. Data model (Phase 0 and 1)

Postgres. Changes go through **migrations** (TypeORM migrations); `synchronize` is turned off.

```
user            id PK, oidc_issuer, oidc_subject UNIQUE, username, username_key UNIQUE (C collation),
                display_name, bio, avatar_url, last_seen_at, created_at, deleted_at

user_settings   user_id PK/FK, last_seen_visibility, photo_visibility, read_receipts BOOL,
                group_add_policy, message_requests BOOL, enter_to_send BOOL, keep_archived BOOL,
                notify_previews BOOL, notify_sounds BOOL, group_notify_mode, mentions_break_mute BOOL,
                dnd_until, quiet_hours BOOL, quiet_start, quiet_end, quiet_zone, theme

chat            id PK (bigint), kind ENUM(self, direct, group), direct_key UNIQUE NULL,
                title, description, avatar_url, created_by FK, created_at,
                edit_info_policy, add_member_policy, send_policy,      -- group settings
                last_message_id, last_activity_at, deleted_at

chat_member     (chat_id, user_id) PK, role ENUM(owner, admin, member),
                joined_at, joined_after_message_id, left_at, removed_by,
                status ENUM(active, request, left, removed),            -- request = message request
                pinned_at, pin_order, archived_at, muted_until, hidden_at,   -- per-user list state
                cleared_before_message_id, marked_unread BOOL,
                last_delivered_message_id, last_read_message_id         -- receipt watermarks
                INDEX (user_id, status, pinned_at, last_activity_at)

message         id PK (bigint, monotonic per shard), chat_id FK, sender_id FK, sender_device_id,
                client_message_id UUID, kind ENUM(text, system, media, mls_control),
                body_ciphertext BYTEA,            -- Phase 2+; plaintext column `body` before Phase 2
                reply_to_message_id NULL, edited_at, deleted_for_all_at, deleted_by,
                created_at
                UNIQUE (sender_id, client_message_id)       -- idempotent sends
                INDEX (chat_id, id DESC)

group_invite    id PK, chat_id FK, code UNIQUE (128 random bits), created_by FK, created_at, expires_at,
                needs_approval BOOL, revoked_at, joins             -- invite links

group_join_request (chat_id, user_id) PK, invite_id FK, created_at, declined_at
                -- waiting for an admin; the row goes when they get in

message_hidden  (user_id, message_id) PK                     -- "delete for me"

message_reaction (message_id, user_id) PK, emoji, private BOOL, created_at   -- private: only its author sees it

saved_message   id PK, (user_id, message_id) UNIQUE, saved_at    -- a pointer, never a copy
                INDEX (user_id, id)

block           (blocker_id, blocked_id) PK, created_at

device          id PK (UUID), user_id FK, label, created_at, last_seen_at, revoked_at,
                mls_signature_public_key, mls_credential                  -- Phase 2

key_package     id PK, device_id FK, package BYTEA, created_at, used_at   -- Phase 2 (MLS KeyPackages)

push_subscription id PK, device_id FK, endpoint, p256dh, auth, created_at, failed_at

user_update     (user_id, seq) PK, type, data JSONB, created_at           -- sync log (§5), pruned at 30 days

report          id PK, reporter_id, person_id, group_id, reason, note, messages JSONB, created_at,
                closed_at, closed_by_id, outcome                          -- Phase 5 (§9.2)

moderator       user_id PK                                                 -- Phase 5 (§9.2)

media           id PK, owner_id, chat_id, blob_key, byte_size, mime_hint, created_at   -- Phase 3 (ciphertext only)
```

**Why the list state lives on `chat_member`:** pins, archive, mute, clear, hide and read
position are *per person*. Keeping them on the membership row makes the chat list one indexed
query, and nothing about another person leaks into it.

**Built in 0.3:** `user` (plus `update_seq`), `user_settings`, `chat`, `chat_member`, `message`
(plaintext `body`), `message_hidden`, `block` and `user_update`. The rest arrive with their
phases. The migration from the old schema was:

| Old | Became |
|---|---|
| `room` | `chat` |
| `room_users_user` | `chat_member` |
| `type` and `directKey` | `kind` and `direct_key` |
| `connected_user`, `joined_room` | dropped (Socket.IO rooms replaced them) |

Existing rooms and messages were carried over. Each group's earliest sender became its owner.

---

## 4. Realtime protocol

### 4.1 Transport

- Socket.IO over WebSocket, with long-polling only as a fallback.
- The Socket.IO event name is the type (`message.send`) and its argument is the data. The
  server announces the protocol version in `hello { protocol, seq }` on every connect.
- Client requests use Socket.IO **acknowledgements** (callbacks). Every ack is
  `{ ok: true, ...result }` or `{ ok: false, error }`, where `error` is a sentence fit to show.
  A refusal for going too fast adds `retryAfter`, in seconds (§4.4).

### 4.2 Client → server

Built in 0.4:

| Event | Data | Ack |
|---|---|---|
| `sync` | `{ sinceSeq }` | `{ updates[], seq, hasMore, reset }` (§5) |
| `chats.list` | `{ before?, folder?: 'main' \| 'archived' }` | `{ chats[], next }`; the main list leaves archived chats out, and its first page carries every pin |
| `chats.folders` | – | `{ archived: { count, unread } }` (1.1) |
| `chat.state` | `{ chatIds[], pin \| archive \| mute: '8h' \| '1w' \| 'always' \| null \| unread \| clear: true \| delete: true }`, one change (delete refuses groups) | `{ results[]: { chatId, me, unreadCount } }`, plus a `chat.state` update per chat to every device (1.1) |
| `chat.pins` | `{ chatIds[] }`: every pinned chat, first to last | `{ results[]: { chatId, me, unreadCount } }`, plus a `chat.state` update per chat (1.1). Refused unless the ids are exactly the chats pinned now |
| `chat.get` | `{ chatId }` | `{ chat }` |
| `direct.open` | `{ userId }` | `{ partner, chat }`, where `chat` is null until the first message creates it |
| `chat.open` / `chat.close` | `{ chatId }` | `{ messages[], hasMore }` / `{}` |
| `messages.page` | `{ chatId, before?: messageId }` | `{ messages[], hasMore }` |
| `message.send` | `{ chatId \| toUserId, clientMessageId, text, replyToMessageId? }` | `{ message, chatId }` |
| `chat.read` | `{ chatId, upTo: messageId }`, capped at the chat's newest; also delivers | `{}`, plus `receipt` updates for the senders (1.5) |
| `message.info` | `{ messageId }`: your own | `{ entries[]: { user, delivered, deliveredAt, read, readAt }, readCount }` (1.4) |
| `message.edit` | `{ messageId, text }`: your own, within 15 minutes | `{ message }`, plus `message.edited` to every member (1.4) |
| `message.react` | `{ messageId, emoji }`: one emoji, or `null` to take yours away | `{}`, plus `message.reactions` to every member who can see the message (4, [#26](https://github.com/Parth2500/Huginn/issues/26)) |
| `message.save` | `{ messageIds[], saved }`: keep up to 100 messages for later, or stop | `{}`, plus `message.saved` to your own devices (4, [#28](https://github.com/Parth2500/Huginn/issues/28)) |
| `saved.list` | `{ before? }`: the last page's `next` | `{ saved[]: { savedAt, message }, chats[], next }`, newest save first, without what you can no longer see |
| `chat.delivered` | `{ chatId, upTo: messageId }`, capped likewise | `{}`, plus `receipt` updates (1.5) |
| `settings.get` / `settings.update` | `{ readReceipts }` for now; the rest with Settings (1.11) | `{ settings }`; your other tabs get a `settings` event |
| `group.create` | `{ title, description?, memberIds[] }` | `{ chat }` |
| `typing` | `{ chatId }` | – |

Planned with their features (`message.send` gains `kind`, `replyTo` and later `ciphertext`):

| Event | Data | Ack |
|---|---|---|
| `messages.page` | adds `around?: messageId, limit` | `{ messages[], hasMore }` |
| `message.edit` | `{ messageId, body \| ciphertext }` | ok / error |
| `message.delete` | `{ messageIds[], scope: 'me' \| 'all' }` | ok / error |
| `receipt` | `{ chatId, deliveredUpTo?, readUpTo? }` | – |

Group management (`group.update`, `group.members.add`/`remove`, `group.role`, `group.leave`,
`group.delete`) and blocks go over **REST**, because they're rare, need clear errors, and are
easy to audit. Their effects reach other people as updates.

**Invite links** are REST too, since the join page has no socket. A broken rule is a 400 and a
link that is unknown, revoked or expired a 404, always with the same sentence.

| Request | Who | Result |
|---|---|---|
| `GET /api/chats/:id/invites` | admins | `{ invites[], requests[] }` |
| `POST /api/chats/:id/invites` | admins | `{ expiresIn: '1d' \| '7d' \| '30d' \| null, needsApproval }` → the link |
| `DELETE /api/chats/:id/invites/:inviteId` | admins | revokes it |
| `POST` / `DELETE /api/chats/:id/join-requests/:userId` | admins | lets someone in / turns them down |
| `GET /api/invites/:code` | anyone signed in | the preview, with `state`: `open`, `waiting`, `declined`, `member` or `full` |
| `POST /api/invites/:code/join` | anyone signed in | joins or asks to; the preview again. Safe to repeat |

When the number of people waiting changes, each admin gets `chat.new` with the new `joinRequests`.

### 4.3 Server → client

- `update { seq, type, data }`: the only push channel for state changes. Built so far:
  `chat.new`, `message.new`, `chat.state` (per-member state with the unread count),
  system messages are `message` rows of kind `system` whose body is a JSON event, sent as
  `system: { type, … }` with no text and worded by each client (built: `group.created`),
  `message.edited` (to every member: the message with its new text and `editedAt`),
  `message.deleted` (to every member: the message again as a tombstone, with `deletedById`)
  `message.reactions` (`{ chatId, messageId, reactions[]: { emoji, userIds[] } }`, the whole set each
  time, so a device never has to add them up),
  `message.saved` (to your own devices: `{ chatId, messageIds, saved }`)
  and `message.hidden` (to your own devices: `{ chatId, messageIds }` deleted for you). Coming
  with their features: `message.edited`, `chat.updated`, `chat.member`, `receipt`,
  `user.updated` and `block`.
- `hello { protocol, seq }` on every connect, `presence` for who's online (see §6.1),
  and `userUpdated` for profile changes (it moves into `update` as `user.updated`).
- `typing` and `presence` are **ephemeral**. They aren't logged in `update` and are never
  replayed.

### 4.4 Rate limits

`api/src/rate-limits/` counts what each person does. Each limit allows a burst and then a steady
rate, set well above what a person does by hand:

| What | At once | Then | Counted per |
|---|---|---|---|
| Any socket request | 600 | 50 a second | person |
| `message.send` and `message.edit` | 60 | 1 a second | person |
| `mls.commit` | 60 | 1 a second | person |
| Starting a direct chat (a first message, or `mls.create`) | 20 | 1 every 3 minutes | person |
| Joining by invite link (REST) | 20 | 1 a minute | person |
| `typing` (dropped silently) | 10 | 1 a second | person |
| Search and looking up a person (REST) | 30 | 2 a second | person |
| Username check | 30 | 1 a second | address |
| Sign-up | 20 | 20 an hour (`SIGN_UPS_PER_HOUR`) | address |
| Reports (REST) | 20 | 1 every 3 minutes | person |

- Over a socket limit the ack is `{ ok: false, error, retryAfter }`; over HTTP it is 429 with
  `Retry-After`. A refused request isn't counted, so retrying never makes the wait longer.
- Clients wait and retry by themselves when a socket wait is 5 seconds or less, so an outbox that
  empties after a day offline only slows down. After a longer wait, or five tries, the error shows.
- Wrong passwords have their own limit (§2.3).
- The counts live in the API process, so they move to Redis when there is a second API server.

---

## 5. Sync and reliability (Phase 0)

The aim: nothing is lost when the connection drops, and every device shows the same state.

- **Per-user update log.** Every durable change a user should see is appended to `update` with
  a per-user, monotonically increasing `seq`, then pushed live. Each device stores the last
  `seq` it applied.
- **Reconnect** sends `sync { sinceSeq }`. The server returns the missed updates in pages of
  200. Updates older than 30 days are pruned hourly. If a device's position falls before the
  oldest kept update, the server answers `{ reset: true }`, and the device reloads its chat list
  and the open chat from scratch. A device that sees a gap in live `seq` numbers syncs too.
- **Idempotent sends.**
  - Every message gets a client-generated `clientMessageId` (a UUID).
  - Retries after a timeout or reconnect are safe: the unique index returns the existing message.
  - This replaces today's "match pending messages by text" trick.
- **Outbox.** Messages written while offline are stored in IndexedDB with their
  `clientMessageId`. They're sent in order when the connection returns, and each becomes ✓
  when its ack arrives.
- **Ordering.** Message ids are server-assigned and monotonic, and the per-socket send queue
  (already built) keeps each sender's order.
- **The local store** (IndexedDB) caches chats, members and recent messages for instant start,
  offline reading and in-chat search. It's the only place decrypted content lives (Phase 2).

---

## 6. Receipts (Phase 1)

Receipts are **watermarks**, not one row per message per reader.

- Each member has `last_delivered_message_id` and `last_read_message_id`.
- A device reports `deliveredUpTo` when it receives messages, and `readUpTo` when the chat is
  open, the tab is visible, and the reader is near the bottom (or has scrolled past those
  messages).
- **The sender's view**, for a message *m* in chat *c*:
  - **delivered** if every other active member's delivered watermark is ≥ *m*
  - **read** if every other active member's read watermark is ≥ *m*
  - In direct chats that's one person. In groups, message info lists everyone.
- **Read receipts off:** that member's read watermark still moves for their own unread badge,
  but isn't shared. Reciprocity: the server stops sending them read updates too.
- **Cost:** one row update per reader per batch, not per message. Updates to senders are
  combined and sent at most every 500 ms per chat.
- **Built 2026-10-24 (1.5):** every chat summary carries `receipts { deliveredUpTo, readUpTo }`,
  the lowest watermarks among the *other* members, and the client compares its own message ids
  against them. A watermark change records a `receipt` update only for members whose own
  messages changed tick, which does the job of the 500 ms batching on the server side; devices
  batch their `chat.delivered` reports per chat every 300 ms. In groups, reads always count
  (WhatsApp's rule); receipts off hides reads only in direct chats, both ways.
- **Times for message info (1.4):** each watermark move is logged in `watermark_log`
  (`chatId, userId, kind d|r, upTo, at`): one row per move, not per message. A message's
  delivered or read time for a member is the earliest move that reached it.

---

## 6.1 Presence and last seen

**Goal:** accurate "online" and "last seen" for contacts, without broadcasting every disconnect
to everyone.

- **Online** means the user has at least one live connection. Presence lives in Redis: a
  per-user connection count, plus a heartbeat that expires after 60 seconds. So a crashed server
  can't leave people "online" forever.
- **Going offline:** when the last connection closes, the server waits a **60-second grace
  period**. If the user reconnects in that time (a network switch, a reload), nothing happens.
  Otherwise it writes `user.last_seen_at` once.
  - Only connections watching that person are told.
  - This is one write per real session end, and the time is accurate to the second.
- **Pull, not push:**
  - A client watches the people on screen: `presence.watch { userIds }` returns how they are now,
    and `presence` events follow until `presence.unwatch { userIds }`. One connection can watch
    500 people.
  - That covers the open chat (every member, in a group, for "2 of 4 others online"), an open
    profile, and the rows in view in the chat list and other lists of people. The People tab
    watches all your contacts while it's open, to list who is online first.
  - `presence.changed` says that whose presence you may see has changed (a new contact, a block,
    your own setting): the client asks again about everyone on screen.
  - Nobody receives presence for people they aren't looking at.
  - **Older clients:** a connection says it works this way with `auth: { presence: 'watch' }`, as
    the web and Android do. One that doesn't (an Android app from before 2026-12-25) still gets
    `onlineUsers`, `presenceBatch` and `presence` for all its contacts, and `presence.get` for one
    person's last seen. That can go once no phone runs such an app.
- **Privacy:** the server answers `presence.get` and `presence.watch` only for contacts, and only
  if the person's *last seen* setting allows it (and, reciprocally, the asker's own setting
  does). Otherwise it returns nothing, and the UI shows no status line.
- **Why not work out last seen on the receiver's device?** This was considered (decisions.md
  D11). A receiver can only notice someone leaving while the receiver itself is online and
  watching. Different devices would show different times, someone who was offline would see
  nothing, and staying accurate would need regular polling, which costs more than one write at
  disconnect.

## 6.2 Search API (Phase 1)

`GET /search?q=` returns three groups, each limited to 5 results, with `hasMore` for "Show all":

- **contacts:** users who share an accepted chat with the searcher
- **groups:** the searcher's groups, matched on the group name or a member's name
- **people:** everyone else, excluding blocked users in both directions

It's the same index-only search as today: a prefix step, then trigram, joined to `chat_member`
for the contact and group checks. New people match anywhere in a name from three characters, and
only the start of a username before that; contacts are few enough to match anywhere from the first
character. "Show all" repeats the request with `limit=50`, the most it returns. While it waits, or
when the server can't be reached, the web app answers contacts and groups from its own chats.

## 7. End-to-end encryption (Phase 2)

### 7.1 Choice: MLS

**MLS** (Messaging Layer Security, RFC 9420) is used for every chat kind, through Wire's
**core-crypto**, which is built on **OpenMLS**: on Android as a native library, in the browser as
WebAssembly run in a web worker.

- **Why MLS:**
  - One protocol for self, direct and group chats.
  - Each device is a member of the group, so multi-device works naturally.
  - Joining and leaving are efficient for large groups.
  - It's an IETF standard with forward secrecy and post-compromise security.
- **Why not Signal:** the Signal protocol (X3DH/PQXDH plus Double Ratchet plus Sender Keys) is
  excellent, but libsignal has no supported browser build. Writing a ratchet ourselves is the
  kind of cryptography no one should hand-roll. The trade-offs are in
  [decisions.md](decisions.md).

### 7.2 Roles

- **The Huginn API is the MLS *Delivery Service*.** It stores and forwards handshake messages
  and ciphertext in order per group, and it can't read them.
- **The *Authentication Service* is Huginn plus Heimdall.** A device's MLS credential binds
  `{ userId, deviceId, signature public key }`. Huginn signs it after a Heimdall-authenticated
  session approves the device.

### 7.3 Devices and keys

- **Each browser profile is a device.**
  - On first use it generates an MLS signature key pair and uploads several **KeyPackages**,
    which others use to add the device to groups.
  - The key store is core-crypto's own encrypted database, in the browser's private file system
    (OPFS). The key to it, and the secret that names the device to the server, are in IndexedDB,
    wrapped by a non-extractable WebCrypto key. Signing out deletes both.
- **Linking a new device:**
  1. The new device signs in through Heimdall.
  2. An existing device approves it, by scanning a QR code or confirming a short code.
  3. The existing device adds the new device to the user's groups.
- **Removing a device** removes it from every group (an MLS commit), so it can't read anything
  new.
- **Self chat** is an MLS group of just the user's own devices.

**In the browser** (`web/src/app/private/encryption/`):

- **Loading:** the library is about 3 MB compressed, so it's fetched only once there is something to
  encrypt. It's served as it comes, from `/core-crypto/<version>/`, copied there by `angular.json`.
- **Several tabs:** the key store can be open only once per browser. `KeyHolder` passes it around
  with a Web Lock. A tab keeps it until another one asks, because opening takes about 0.3 s.
- **Each message decrypts once,** so its text is kept in IndexedDB (`plain`), under the hash of its
  ciphertext, before MLS moves on. Whichever tab decrypts an update moves `decryptedSeq`, and the
  others read what it kept. What the server sends again is matched by that hash, and must be the
  same message, chat and sender.
- **Updates are worked through one at a time,** in order. If the keys can't be opened, the updates
  are tried again; after a minute they go on, and `skippedSeq` remembers where to return to.
- **A browser that can't keep keys** (no OPFS, private windows in some browsers, plain http) never
  registers as a device. Its owner's new chats are plain, and say "Not encrypted". Chats that are
  encrypted show "Couldn't decrypt this message" there.

### 7.4 Messages under MLS

- `message.body_ciphertext` holds the MLS application message. Inside, the decrypted payload is
  structured, and the server never sees it:
  `{ kind, text, replyTo: { id, senderId, excerpt }, entities, linkPreview, media: { key, digest, … } }`.
- **Edit** is a new application message `{ editOf, text }`. **Delete for everyone** is
  `{ deleteOf }`, and the server also wipes the target's ciphertext. Reactions (Phase 4) follow
  the same pattern. Until chats are encrypted they are plain rows in `message_reaction`, and an
  encrypted chat refuses `message.react`, or the server would learn them. Saving a message works
  there: the server keeps only its id, and the device shows its own decrypted copy.
- **Receipts and typing stay plaintext metadata.** The server needs them to route and store
  watermarks, and they carry no content.
- **Membership changes** (add, remove, leave) go through the same requests and permission rules as
  in a plain group. The keys follow with the next message:
  - Each change, and each sign-in that ends, raises the group's *members version*. A
    message must carry the version it was encrypted for, or the server refuses it (`members`).
  - Whoever writes first asks for the current people and devices (`mls.members`), commits the
    removal of devices of people who left or signed out, adds those of people who joined, and only
    then encrypts. So whoever is out can't read the next message, and nobody has to be online when
    they leave.
  - A writer only does this for the people it sees in the group itself.
  - A device with no key packages left, or one the writer couldn't let in, joins by itself with an
    external commit, at the first commit or message it hears. That first message it can't read.
- **A group is encrypted from its creation or not at all.** Everyone in it needs a device with keys;
  otherwise it starts plain and says "Not encrypted". Nobody without keys can be added to an
  encrypted one. Existing plain groups stay plain.
- **Sizes:** devices are let in up to 200 at a time, with commits of about 70 kB. The welcome and
  the group info grow with the whole group, by about 250 bytes a device, and the server takes up to
  256 kB of each: about 950 devices. Beyond that a group goes on without the newest ones.

### 7.5 Features that change under encryption

| Feature | How it works when the server can't read |
|---|---|
| Search in chat | On the device, over the IndexedDB store (built that way from Phase 1) |
| Notification previews | The notice says only that there is an encrypted message. An open tab, or the phone that a push wakes, decrypts it and words the preview. With no tab open the browser says "New message": the key store needs a dedicated worker, which a service worker can't start. |
| Link previews | The **sender's** device fetches the preview and sends it inside the encrypted payload |
| Reply excerpts | Taken from the sender's local copy and encrypted with the reply |
| History on a new device | Not readable, by design, unless **encrypted backup** is on: the device uploads an archive encrypted with a key derived from a recovery key or passphrase (Argon2id) |
| Moderation | Only through user reports, which carry the decrypted messages from the reporter's device. Message franking (a later step) lets moderators verify a report is genuine. |
| Group invite links | The link adds you to the *Huginn* membership, and the keys follow as for any new member (7.4). Joining, or asking to, needs a device with keys, or the server refuses it (`keys`); the web's join page then makes the browser one and tries again. |

### 7.6 Verification

- **Safety number:** a fingerprint over both users' credentials, shown as 60 digits and a QR
  code. Verifying it marks the contact as verified.
- **Key changes:** any change of credential (a new device, a reset) posts a system line and
  clears the verified mark.

### 7.7 Honest limits

- **Web E2EE trusts the code the server sends.** Mitigations: strict CSP, Subresource
  Integrity, reproducible builds with published hashes, and later an optional installable
  desktop app.
- **The server decides who is in a group.** It could add someone, but not without everyone seeing
  them in the list of people: devices don't encrypt for anyone they don't show.
- **Metadata is visible to the server:** who talks to whom, when, group membership, and sizes.
  Reducing it (sealed sender, padding) is future work.
- **Profiles are not encrypted:** name, photo, bio and username are public by design.

---

## 8. Notifications (Phase 1; encrypted previews in Phase 2)

Built for 1.9 ([#9](https://github.com/Parth2500/Huginn/issues/9)) in `api/src/notifications/`.

1. **Who hears** (`NotificationsService.noticesFor`): after a message is stored and acknowledged,
   each other active member is checked. Nobody hears when:
   - they are the sender (on any device)
   - they are in do-not-disturb (`dndUntil`) or their quiet hours. Quiet hours are kept as clock times
     and an IANA time zone, and checked against that zone's clock at each message (`quiet-hours.ts`),
     so there is no job to run at the start or end, and summer time needs no care
   - the chat is muted or archived, or it's a group set to "only mentions and replies", unless
     the message replies to them and *Mentions break through mute* is on. @mentions join this
     rule when they exist (4.x).
   - the chat is a message request (only `active` members are asked)

   A retried send (same `clientMessageId`) notifies nobody again.
2. **The notice** is `{ chatId, messageId, title, body, sound }`. Direct chats: the sender's name
   and the first 120 characters. Groups: the group's title and "Sender: text". With previews off,
   `title` and `body` are null, and devices say "New message". The server builds the preview from
   plaintext in Phase 1. For an encrypted message it sends `encrypted: true` and no body, and the device words it (§7.5).
3. **One channel per device:**
   - Every open tab gets a `notify` socket event. The tab knows whether the chat is on screen, so
     it decides between nothing, a sound, and a system notification.
   - A browser with no open tab (no socket in its session) gets a **Web Push**: VAPID (RFC 8292),
     an encrypted payload (RFC 8291), a 24-hour TTL, and `Topic: chat-<id>`, so the push service
     keeps only the latest push for each chat. It also carries `unread`, the person's total for
     the app badge (`NotificationsService.unreadTotals`), since no tab is open to count.
4. **Subscriptions** (`push_subscription`): `PUT /api/notifications/subscription` saves the
   browser's subscription for the current session, and `DELETE` removes it. Signing out deletes the
   session, and the subscription goes with it. Only endpoints at the browsers' push services are
   accepted (FCM, Mozilla, Apple, Windows), so nobody can point Huginn's server at another
   address. A 404 or 410 from the push service deletes the subscription.
   - An Android app with no open connection gets an **FCM** push: data only, high priority, with
     the same notice. Its token is saved per session (`PUT /api/notifications/device`, table
     `device_token`), so signing out removes it. Google can read the preview until Phase 2.
   - A **call** also pushes to the callee's Android devices, connected or not: nothing in do not
     disturb or quiet hours, and no caller's name with previews off.
5. **Settings** travel with `settings.get` and `settings.update`, next to read receipts:
   `notifyPreviews`, `notifySounds`, `groupNotifyMode` (`all` or `mentions`), `mentionsBreakMute`,
   `dndUntil`, and `quietHours`, `quietStart`, `quietEnd` ("HH:MM") and `quietZone`. Turning quiet
   hours on needs a zone. A ring in an open app is the app's to silence, so clients check the same
   rule themselves. Every tab of the person gets the new `settings`.
6. **The service worker** (`web/public/sw.js`, with the tab's side in `NotificationsService`):
   - a hidden tab passes its `notify` to the worker, which drops it while any window is visible
   - shows the notification with `tag = chatId`, so each chat replaces its own notification
   - opens or focuses the chat when clicked
   - a tab showing Huginn but another chat only plays the sound, once across tabs (Web Locks)
7. **Badges:** the app badge (PWA) and tab title count unread messages in unmuted chats. An open
   tab sets both; with every tab closed, the service worker sets the badge from the push.
8. **Not yet:** pushes go out from the API process right after the send. A queue and a separate
   push worker come with scaling (Phase 5).

---

## 9. Blocking and requests (Phase 1)

- `block` is checked on:
  - **send:** the message is accepted and stored, but never delivered to the blocker. The
    sender sees ✓ only.
  - **presence and profile fan-out:** suppressed both ways.
  - **group adds:** refused.
  - **search:** blocked people are hidden from the blocker's results.
- **Message requests:** a new direct chat from a stranger creates the recipient's `chat_member`
  with `status = request`, or `active` if the recipient turned `message_requests` off (someone they
  blocked always gets `request`, which stays out of sight). Requests don't produce push
  notifications or read receipts, but they do move the delivered watermark (✓✓). Accepting
  sets the status to `active`. Until then the sender's own state has `awaitingAcceptance: true`; a
  `chat.state` update to the sender clears it.

### 9.1 Export and account deletion (Phase 5)

- `GET /api/account/export` streams one JSON document, reading messages 1,000 at a time. A failure
  part way breaks the connection, so half a file never looks whole. One export at a time per person.
- `POST /api/account/delete` takes `{ password }`, or `{ username }` for an account without one.
  Wrong passwords count towards the sign-in limit. `DeleteAccountService` ends a call in progress,
  leaves each group in a transaction of its own, then erases the rest in one.
- The `user` row stays, emptied, with `deleted_at` set, because messages and direct chats point to
  it. `toPublicUser` turns such a row into `{ displayName: "Deleted account", deleted: true }`.
  Names kept in system lines are replaced too.
- The other person in a direct chat gets `chat.new` again, so devices that were away learn of it;
  open apps also get `userUpdated`. A request nobody accepted sends `chat.removed`.
- **With encryption:** the person's devices go, and with them their key packages and waiting welcomes.
  Encrypted messages are marked in the export without a text, which the server doesn't have.

### 9.2 Reports (Phase 5)

`api/src/reports/`, over REST:

| Request | Who | What |
|---|---|---|
| `POST /api/reports` | anyone signed in | report a person or a group, with a reason, a note and up to 20 messages |
| `GET /api/reports/access` | anyone signed in | whether you're a moderator, and how many reports are open |
| `GET /api/reports?closed&before` | moderators | a page of reports, newest first |
| `POST /api/reports/:id/close` | moderators | `acted` or `dismissed` |

- The server only takes messages the reporter can see, and stores its **own copy** of the text, so a
  report can't be made up and deleting the message doesn't undo it. For an encrypted chat it can't
  read the message, so it keeps the reporter's text and marks it `verified: false`, until message
  franking (§7.5).
- Moderators see a report's messages and nothing else of the chat.
- Deleting an account (§9.1) removes the reports about it and its moderator role, and takes its name
  out of reports it made, closed, or has messages in.
- Whoever runs the server picks moderators with `node dist/moderators.js add <username>`; there is no
  way to become one through the API.

---

## 10. Permissions (Phase 1)

There's one policy function on the server, `can(action, role, group)` in `chat/group-policy.ts`.
Group changes are `group.*` socket events (the photo is `POST chats/:id/photo`), and each posts a
system line. Someone who leaves or is removed keeps history up to that line
(`leftAfterMessageId`); a deleted group sends `chat.removed`. The UI mirrors it to hide controls, but never relies on that.

| Action | Owner | Admin | Member |
|---|---|---|---|
| Send message | ✓ | ✓ | ✓ unless `send_policy = admins` |
| Edit info | ✓ | ✓ | if `edit_info_policy = all` |
| Add members | ✓ | ✓ | if `add_member_policy = all` |
| Invite links, and who joins by them | ✓ | ✓ | – |
| Remove member | ✓ | ✓ (not admins or the owner) | – |
| Promote / demote | ✓ | – | – |
| Change group settings | ✓ | – | – |
| Delete any message for everyone | ✓ | ✓ | – (own only, within 15 minutes) |
| Transfer ownership / delete group | ✓ | – | – |
| Leave | ✓ (after transfer) | ✓ | ✓ |

---

## 11. Client architecture (Angular)

- **Stores** hold state in Angular signals:
  - `ChatsStore` (list, member state; built)
  - `MessagesStore` (per chat, windowed; built)
  - `OutboxStore` (built)
  - `PresenceStore` and `SettingsStore` (Phase 1)
  - `CryptoService` (a web worker running OpenMLS WASM, Phase 2)
  
  `LocalDb` keeps one IndexedDB database per account (chats, recent messages, the outbox and
  the last applied `seq`), deleted on sign-out.
  
  Components read from the stores, so no more per-component socket subscriptions.
- **The sync engine** applies `update` events to the stores and to IndexedDB in one place.
- **The service worker** handles push, notification clicks, an offline app shell, and cached
  avatars.
- **Versions (milestone 0.2, done):** Angular 22 (standalone, signal inputs and queries, the new
  control flow) and NestJS 12. Since 0.4 every component under the dashboard is OnPush. The
  public sign-in pages, the root and the toast host are still `Eager` until 0.5 rewrites them,
  and then the app drops `zone.js`.

---

## 12. Quality gates (every phase)

- **API:** end-to-end tests with real Socket.IO clients against a test Postgres. These cover
  permissions, blocks, receipts, sync after disconnect, and idempotent sends.
- **UI:** Playwright tests with two browser contexts for the live flows, plus a visual check of
  the main screens in light and dark at 390px and 1440px.
- **Accessibility:** automated checks (axe) plus a keyboard pass on every new surface.
- **Security:**
  - dependency scanning
  - CSP and SRI
  - rate limits on auth-adjacent routes
  - Phase 2: an external review of the MLS integration

## 13. Operations

**Metrics.** `api/src/metrics` serves Prometheus's text format on a port of its own
(`METRICS_PORT`), never under `/api`, so the public address can't reach it. Without the port,
nothing is measured. Labels hold only event names, route patterns and fixed words: never an id, a
name or message content.

| Metric | What it tells you |
|---|---|
| `huginn_connected_sockets`, `huginn_people_online` | Signed-in connections, and the people behind them. A phone that a push woke only to fetch a message (`mode: 'quiet'`) isn't counted |
| `huginn_realtime_request_seconds{event, outcome}` | Time to answer each realtime request. For `message.send` it includes handing the message to every connected recipient. `refused` is a rule saying no; `error` is a fault |
| `huginn_http_request_seconds{method, route, status}` | The same for HTTP. `route="none"` never reached a route (no session, or no such address) |
| `huginn_db_query_seconds{kind}`, `huginn_db_query_errors_total{kind}` | Time in Postgres (whole milliseconds), and failed queries |
| `huginn_db_connections`, `huginn_db_connections_idle`, `huginn_db_waiting` | The connection pool. Queries waiting for long mean it's too small |
| `huginn_pushes_total{channel, outcome}` | Pushes `sent`, `failed`, or `gone` (the device unsubscribed) |
| `nodejs_*`, `process_*` | Event-loop lag, memory, garbage collection, CPU |

**Backups.** `scripts/backup.sh` saves the database (`pg_dump`) and the photos. `scripts/restore.sh`
restores into a new database first, then swaps it in, so a bad backup changes nothing. A device
may have seen updates newer than the backup, so a restore empties the update log (§5) and moves
everyone's `seq` past any position a device could hold: each one is told to reset, and loads
afresh. It also withdraws the one-time key packages (§7.3), since some were used after the backup;
devices upload new ones when they connect. A device whose MLS group is ahead of the restored one
joins again by itself. CI makes and restores a real backup on every change (`scripts/test/backup-test.sh`).

Not built yet: tracing and alerts.
