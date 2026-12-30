# Huginn roadmap

Phases build on each other. Each feature below is tracked as a GitHub issue
([Parth2500/Huginn issues](https://github.com/Parth2500/Huginn/issues), one milestone per phase). Each milestone is a shippable slice: it ends with the app working,
tested and demoable, never half-migrated.

## Why this order

1. **Foundations first.** Pins, archive, receipts and multi-device all need per-member chat
   state, reliable sync and idempotent sends. Building features on the current model and then
   moving them would mean doing them twice.
2. **Core features before encryption,** but built *encryption-ready*: every message travels in
   the new envelope, search runs on the device, and nothing on the server depends on reading
   message text. Encryption then swaps the body for ciphertext without redesigning features.
3. **Encryption before media.** Media has to be encrypted from the first upload, and retrofitting
   encryption onto stored files is painful.
4. **Expression after media.** Reactions and polls are pleasant but don't change the
   architecture.
5. **Production hardening** runs alongside from Phase 0 (tests, migrations, rate limits), and
   finishes in Phase 5 with scale and operations.
6. **Audio calls last.** They're a separate real-time system (WebRTC, TURN), with no dependency
   from the rest.

## Definition of done (every milestone)

- Works at 390px and 1440px, in light and dark, with keyboard only and with a screen reader.
- Every state is designed: empty, loading, error, offline, no permission.
- API end-to-end tests and Playwright tests for the new flows, run in CI.
- The design detector is clean, and DESIGN.md is updated for new components.
- PRODUCT.md and these docs are updated if behaviour changed.
- The demo database can be reset to a clean seed, so demos start fresh.

---

## Phase 0: Foundations

| # | Milestone | Done when |
|---|---|---|
| 0.1 ✓ | **Rename to Huginn** (done 2026-10-21) | The UI, page title, favicon, logo mark, package names, docker services, docs and API Swagger title all say Huginn. "ChatApp" appears nowhere. |
| 0.2 ✓ | **Everything on latest** (done 2026-10-21; see the note below) | Angular, NestJS, TypeORM, Socket.IO, TypeScript, Node (current LTS) and Postgres all on current releases. Angular moved to standalone components, signals and the new control flow. TypeORM migrations replace `synchronize`. CI runs the build, lint and tests, and real tests replace the old scaffold specs. |
| 0.3 ✓ | **New data model** (done 2026-10-21) | `chat` and `chat_member` (with per-user state and watermarks), `message` with `client_message_id`, `block` and `user_settings` tables, per [architecture.md §3](architecture.md#3-data-model-phase-0-and-1). Existing features work on it. |
| 0.4 ✓ | **Protocol v1** (done 2026-10-21) | The event envelope, acknowledgements, idempotent `message.send`, the per-user `update` log with `sync`, and the IndexedDB local store with outbox. Killing the API mid-conversation and restarting it loses nothing, and pending sends complete. |
| 0.5 ✓ | **Cookie sessions and the auth seam** (done 2026-10-21) | Sign-in moves from a token in `localStorage` to an httpOnly cookie session, and sockets authenticate with the cookie. All sign-in code sits behind an `AuthProvider` interface, with today's password login as `LocalPasswordProvider`. |
| 0.6 ✓ | **Heimdall sign-in** (done 2026-10-21) | `HeimdallOidcProvider`: confidential BFF client, PKCE, `state`, `nonce`, RFC 9207 `iss`, ID token checked against JWKS. "Continue with Heimdall" next to the password, a welcome page to choose a username, and linking from the profile. No Heimdall tokens kept. See [architecture.md §2.2](architecture.md#22-how-huginn-connects-backend-for-frontend-built-2026-10-21). |

**Where 0.1 and 0.2 landed:**

- **Renaming:** folders are now `web/` and `api/`. Docker runs Node 24 and Postgres 18.
- **Versions:**
  - Angular 22.2, with standalone components, the `@if`/`@for` control flow, `inject()`, and
    signal inputs, outputs and queries.
  - NestJS 12.2, TypeORM 1.1, Socket.IO 4.8 and TypeScript 6.0.
  - Vitest replaces Karma and Jest. ESLint 10 runs with a flat config.
- **Database:** TypeORM migrations replace `synchronize`. The baseline is checked against the
  live schema (identical columns and indexes).
- **Tests:**
  - API unit tests (27) and API end-to-end tests against Postgres (13), which caught a
    presence leak to all users that's now fixed.
  - Web component tests (21).
  - CI on GitHub Actions, with actions pinned by SHA, plus Dependabot.
- **Follow-up:** Angular 22 makes OnPush the default. The existing components are marked
  `ChangeDetectionStrategy.Eager` for now. Moving their state to signals, then going zoneless,
  is folded into 0.3 and 0.4, as those milestones rewrite the same components.

**Where 0.5 landed:**

- **Sessions** are rows in `session` (only a SHA-256 of the token is stored), behind an httpOnly,
  `SameSite=Lax` cookie (`__Host-huginn_session` in production). They end after 30 days unused
  or 90 days in all. Signing out deletes the row and disconnects that session's sockets in every
  tab, and other browsers stay signed in.
- **Cross-site protection:** changes and socket handshakes from an origin outside `APP_ORIGINS`
  are refused.
- **The seam:** `AuthProvider` with `LocalPasswordProvider`, chosen in one line of `AuthModule`.
  Routes moved to `/api/auth/{register,login,session,logout}`. Sign-in gives one answer for an
  unknown email and a wrong password, and takes the same time for both. JWT is gone.
- **Web:** `AuthService` asks `/api/auth/session` who is signed in. The socket goes through the
  same origin as the app. Only a non-secret profile is remembered, so the app still opens from
  the device's copy when the server is down.
- **Verified:** 30 API unit, 26 API end-to-end and 28 web tests, plus a two-browser run: sign-in,
  no script-visible cookie or stored token, live messages over the cookie socket, reload,
  second tab, sign-out reaching the other tab, and offline start with reconnect.

**Where 0.3 and 0.4 landed:**

- **Data model:** `chat`, `chat_member` (role, status, pins, archive, mute, clear point, read
  and delivered watermarks), `message` with `clientMessageId`, `message_hidden`, `block`,
  `user_settings` and the `user_update` log. The migration carried the existing rooms and
  messages over instead of starting clean, and made each group's earliest sender its owner.
- **Protocol:** requests are acknowledged (`{ ok, ... }` or `{ ok: false, error }`), sends are
  idempotent on `clientMessageId` and ordered per socket, and every durable change is an
  `update { seq, type, data }` recorded in the same transaction as the change. The log is pruned
  after 30 days, and a device behind the pruned point is told to reload.
- **Web client:** signal stores (`ChatsStore`, `MessagesStore`, `OutboxStore`) over an IndexedDB
  copy per account, cleared on sign-out. `ChatService` is the sync engine. Every component
  under the dashboard is OnPush.
- **Verified:** with the API stopped, two messages were sent, the page reloaded, and both were
  still shown as pending. After a restart each was stored once, in order, delivered to the
  other person, and the outbox emptied. Tests: 27 API unit, 19 API end-to-end, 23 web.
- **Carried forward:** going zoneless (`zone.js` is still loaded) once the public sign-in pages
  are rewritten in 0.5. The automated version of the restart test joins the Playwright suite
  when it's set up.

---

## Phase 1: Core messenger

| # | Milestone | Includes |
|---|---|---|
| 1.1 ✓ | **Chat list power** (done 2026-10-24, [#1](https://github.com/Parth2500/Huginn/issues/1); the Message requests folder comes with 1.8a) | Pin (limit 5, drag to reorder), the Archived and Message requests folders, mute (8h, 1 week, always), mark read/unread, delete chat, clear chat, filters (All, Unread, Groups), row menus, swipe actions, Undo snackbars |
| 1.2 ✓ | **Multi-select** (done 2026-10-24, [#2](https://github.com/Parth2500/Huginn/issues/2); deleting groups in bulk waits for leaving, 1.7) | Selection mode for chats (bulk archive, mute, read, pin, delete) and for messages (copy, delete) |
| 1.3 ✓ | **Notes to self** (done 2026-10-24, [#3](https://github.com/Parth2500/Huginn/issues/3)) | Self chat kind, auto-pin, search entry |
| 1.4 ✓ | **Message actions** (done 2026-10-24, [#4](https://github.com/Parth2500/Huginn/issues/4)) | Reply with quote and jump, edit (15 minutes, with "edited"), delete for me, delete for everyone (15 minutes; admins always), tombstones, copy, message info |
| 1.5 ✓ | **Ticks** (done 2026-10-24, [#5](https://github.com/Parth2500/Huginn/issues/5); message info comes with 1.4) | Sent, delivered and read from watermarks; failed with retry; read-receipt privacy with reciprocity |
| 1.6 ✓ | **Timeline polish** (done 2026-10-24, [#6](https://github.com/Parth2500/Huginn/issues/6); more system events come with 1.7) | Unread divider and scroll-to-first-unread, drafts per chat, simple formatting, system messages |
| 1.7 ✓ | **Groups, full** ([#7](https://github.com/Parth2500/Huginn/issues/7)) | Group info drawer, edit name/photo/description, members list with roles, add and remove, promote and demote, group settings, leave (with owner transfer), delete for everyone, announcements mode |
| 1.8a ✓ | **Blocking and message requests** (Block and Unblock also from contact info; [#8](https://github.com/Parth2500/Huginn/issues/8); server and Android done 2026-12-15, web 2026-12-23, the sender's "hasn't accepted yet" note and the off switch on server, web and Android 2026-12-25, delivered ticks while a request waits 2026-12-25) | Block and unblock, the blocked list, message requests (accept, delete, block) |
| 1.8b | **Privacy and last seen** ([#64](https://github.com/Parth2500/Huginn/issues/64); server and Android done 2026-12-15, web and photo privacy for message senders 2026-12-24, watch-on-open presence on the server, web and Android 2026-12-25) | Privacy settings (last seen, photo, groups), last seen with the 60-second grace period and watch-on-open presence |
| 1.9 ✓ | **Notifications** (mentions arrive with 4.x; [#9](https://github.com/Parth2500/Huginn/issues/9)) | Permission banner, in-tab notifications, Web Push through the service worker, previews on/off, sounds, per-chat mute, mentions breaking mute, do-not-disturb, app badge |
| 1.9b ✓ | **Grouped search** (server API and Android done 2026-12-15, web 2026-12-24; [#10](https://github.com/Parth2500/Huginn/issues/10)) | Contacts, Groups and New people in one search box, from the server, with "Show all" |
| 1.10 | **Search in chat** ([#11](https://github.com/Parth2500/Huginn/issues/11); Android done 2026-12-15, its results list 2026-12-25; web 2026-12-24) | Device-side index over the local store, highlighted matches with ↑/↓, a results list, "search older messages" |
| 1.11 | **Settings** (Android done 2026-12-15: Privacy, Blocked people, Devices, Keep chats archived, Account, Enter to send, Edit profile name and bio; web done 2026-12-24, with theme sync and keyboard shortcuts; Android profile photo, username, theme and text size sync and notification settings 2026-12-25; web text size 2026-12-25) | All sections; signed-in devices with sign out; theme switch; keyboard shortcuts |
| 1.12 ✓ | **Phone layout** (done on Android 2026-12-15, [#66](https://github.com/Parth2500/Huginn/issues/66)) | A bottom bar (Chats, People, You), New message as a full screen, New group in two steps |

**Where Phase 1 stands (2026-12-15):** chat works on Android and is feature-complete apart from the gaps named in rows 1.8b, 1.10 and 1.11 (transfer ownership without leaving). Every Android screen in `docs/mockups/pages` now exists; the ones whose features belong to later phases (Media, Storage, Attach, Forward, the date picker) are built from the renders and say "Not available yet" where they would need a server. The web client has 1.8a (2026-12-23), 1.8b, 1.9b, 1.10 and 1.11 (2026-12-24), apart from what those rows name. From here the work adds features on top of working chat.

Phase 1 also sets up Playwright tests in CI ([#65](https://github.com/Parth2500/Huginn/issues/65)), which the definition of done asks for. The setup and the message request and blocking tests came first (2026-12-23), then the flows of 0.4, 0.5 and 1.1 to 1.9, including a server restart with pending sends (2026-12-24). The leftovers of 1.7 and 1.9 ([#63](https://github.com/Parth2500/Huginn/issues/63)) were built on 2026-12-25: member search, "Already in this group", and an app badge that stays right with every tab closed. A screen reader and a real phone still have to be tried.

**Showpiece checkpoint A:** a 5-minute demo covers every feature you listed, live, across two
browsers.

---

## Before Phase 2: the Android app ([#52](https://github.com/Parth2500/Huginn/issues/52))

A native client, started ahead of Phase 2 so encryption is built in both apps. The first version
signs in, lists chats, sends and receives, and notifies. It then catches up with the web:
messages, starting chats, the chat list, groups, your profile and settings, accounts.

So far it also replies, edits, deletes, shows message info, online and typing status, and starts
direct chats by username. Still missing from those two steps: selecting several messages, contacts
and profile views.

---

## Phase 2: End-to-end encryption

| # | Milestone | Includes |
|---|---|---|
| 2.1 | **Crypto core** | core-crypto (MLS) in a WASM web worker, device keys in IndexedDB, KeyPackage upload and refill, a device registry API |
| 2.2 | **Encrypted chats** | Every new chat is an MLS group. Text, edits, deletes, replies and system changes go as encrypted messages. Membership changes are MLS commits checked against permissions. |
| 2.3 | **Encrypted notifications** | The service worker decrypts push payloads for previews, with a "New message" fallback |
| 2.4 | **Devices** | Link a device by QR or short code, the linked devices list, remove a device |
| 2.5 | **Trust** | Safety numbers, QR verification, verified badges, key-change notices, the encryption notice in every chat |
| 2.6 | **Encrypted backup** | Recovery key or passphrase (Argon2id), encrypted history archive, restore on a new device |
| 2.7 | **Review** | An external review of the MLS integration and key storage, plus CSP, SRI and reproducible-build hashes published |

Where it stands: 2.1 and one-to-one chats and Notes to self of 2.2 are built on the server, Android
and the web, behind `ENCRYPTED_CHATS`, which is off by default. Groups stay plain so far. Before
turning it on: try it on real phones, and let Android keep `lastSeq` when its `CACHE_VERSION` is
raised (see the note there), or messages it hadn't fetched yet stay unreadable.

**Showpiece checkpoint B:** the database shows only ciphertext. Two browsers chat, a third
device is linked and verified, and a removed device can't read new messages.

---

## Phase 3: Media and files

Encrypted uploads to object storage with per-file keys. Photos and videos (sent, not called),
files up to 100 MB, voice notes, link previews generated by the sender, the shared-media tab,
storage quotas, and thumbnails made on the device.

## Phase 4: Expression (nice to have)

Reactions, forwarding (with "forwarded many times"), saved messages, @mentions, polls, pinned
messages, invite links (✓ done on the server, web and Android 2026-12-30, [#32](https://github.com/Parth2500/Huginn/issues/32)), scheduled quiet hours (✓ done 2026-12-30, [#33](https://github.com/Parth2500/Huginn/issues/33)).

- **Reactions** ✓ on the server, the web and Android (2026-12-30, [#26](https://github.com/Parth2500/Huginn/issues/26), [#101](https://github.com/Parth2500/Huginn/issues/101)).
- **Saved messages** ✓ on the server and the web (2026-12-30, [#28](https://github.com/Parth2500/Huginn/issues/28)); Android with #101.

## Phase 5: Production

- **Scale:** the Socket.IO Redis adapter, presence in Redis, read replicas, PgBouncer,
  partitioning messages, a fan-out queue.
- **Safety:** rate limits everywhere (built: architecture.md §4.4), reporting
  (built on the server and web: product-spec.md §5.3), suspending accounts, abuse detection on
  metadata.
- **Operations:** metrics, tracing, alerts, load tests to 100,000 sockets, backups with tested
  restores. Metrics and backups are built ([architecture §13](architecture.md#13-operations)).
- **Compliance** ([#37](https://github.com/Parth2500/Huginn/issues/37)): export my data and delete
  my account (server, web and Android done 2026-12-30), a privacy policy written from the real data flows
  ([draft](privacy-policy-draft.md), to be finished by the server's owner), and destroying the
  encrypted backup, once 2.6 adds it.

## Phase 6: Calls (future)

Audio-only WebRTC calls: one-to-one first, then groups of up to 8 through an SFU, with
end-to-end encryption using SFrame. TURN/STUN servers, ringing over push, and call history in
the chat.

---

## Epics (future)

Epics are larger efforts that span several phases. Each is one GitHub issue (label `epic`, no
milestone) and is split into its own phases, as sub-issues, when work starts.

### Native Android app ([#52](https://github.com/Parth2500/Huginn/issues/52))

The same chat app as a native Android client, with system notifications. If the web design
doesn't feel right on a phone, it gets redesigned then. Until then, the web work keeps the door
open:

- **Push:** Android gets push through FCM, not Web Push, so the push worker should support more
  than one provider. Payloads stay end-to-end encrypted and are decrypted on the device.
- **Sign-in:** OAuth through Heimdall with PKCE from a native client, not cookies only.
- **API:** REST and Socket.IO stay usable from clients other than the browser.
- **Devices and keys:** the phone is one more device in the multi-device and encryption model.
