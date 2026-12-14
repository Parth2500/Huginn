# Android App First Version Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A native Android app for Huginn: sign in, chat list, chat, live send and receive, offline reading and notifications.

**Architecture:** `android/core` is plain Kotlin: models, sign-in, and a sync engine that talks to a `Transport` and writes to a `ChatStore`. `android/app` is Compose and supplies both (Socket.IO, Room). Screens read only from Room. The one server change is a second push channel for Android devices.

**Tech Stack:** Kotlin 2.5.0, AGP 9.5.3, KSP 2.3.15, Compose BOM 2026.12.00, Room 2.8.5, kotlinx.serialization 1.13.0, coroutines 1.11.0, OkHttp, socket.io-client 2.1.2, JUnit 4.13.2. API: NestJS, TypeORM, `jose` (already a dependency).

**Spec:** `docs/huginn/android-design.md`

Backup and restore are not in this plan (owner, 2026-12-14: added later).

## Global Constraints

- App id `io.github.parth2500.huginn`; `minSdk` 29, `compileSdk`/`targetSdk` 37.
- `core` has no `android.*` or `androidx.*` imports.
- HTTPS only; the server address is typed by the user. No server or tailnet address anywhere in the repo (it is public).
- No Android backup of app data: `android:allowBackup="false"`, and `dataExtractionRules` and `fullBackupContent` exclude everything.
- Git-ignored: `local.properties`, `google-services.json`, `keystore.properties`, `*.jks`.
- JSON: `ignoreUnknownKeys = true`; user ids arrive as `Id` (`@SerialName("Id")`); dates are ISO-8601 strings.
- Protocol version 1 (`hello.protocol`). Any other version shows "Update Huginn to keep chatting."
- Behaviour that the web already has is copied from the web: `web/src/app/private/helpers/chat-display.ts`, `services/chat.service.ts`, `state/chats.store.ts`.
- Room `exportSchema = true`, schemas committed, no destructive migration.
- Every screen: loading, empty, offline and error states, light and dark, TalkBack labels. Colours and type from `web/src/styles.scss`.
- Branch `feat/android-app`. Commit after each task; push and merge only when the owner asks.

## Review Focus

1. **App sent to the background** while connected: the next message must arrive as a notification. The server skips sessions with an open socket, so the app disconnects (Tasks 4, 5, 7).
2. **Signed out elsewhere or session expired** mid-use: sign-in screen, not an endless "Connecting" (Task 4).
3. **Away for over 30 days, or a missed update:** `sync` answers `reset: true`, or a `seq` gap appears: the list ends up matching the server (Task 4).
4. **Send times out, then Retry**, though the server had stored it: one message, not two (Task 4).
5. **No notification permission or no Firebase project:** everything else still works (Task 8).

---

### Task 1: A project that builds

**Files:** Create `android/settings.gradle.kts`, `android/build.gradle.kts`, `android/gradle/libs.versions.toml`, `android/gradle.properties`, `android/gradlew` + wrapper, `android/core/build.gradle.kts`, `android/app/build.gradle.kts`, `android/app/src/main/{AndroidManifest.xml,java/io/github/parth2500/huginn/{MainActivity.kt,ui/Theme.kt}}`, `android/.gitignore`. Modify `.github/workflows/ci.yml`.

**Interfaces:** Produces modules `:core` (Kotlin JVM, `jvmTarget` 17) and `:app`; `HuginnTheme(content: @Composable () -> Unit)`.

- [ ] **Step 1:** Generate the wrapper with the Gradle in `~/.gradle/wrapper/dists` (none is on the PATH). Use 9.5.0, or the minimum AGP 9.5.3 asks for. AGP 9 has Kotlin built in: apply no `org.jetbrains.kotlin.android` plugin, unless it clashes with the Compose, serialization or KSP plugins (then `android.builtInKotlin=false` and apply it, as Roundelay does). Set `sdk.dir` in `local.properties`; if an SDK package is missing, install `cmdline-tools` first.
- [ ] **Step 2:** Add both modules, a `MainActivity` showing "Huginn" in `HuginnTheme` (light and dark from `styles.scss` `light-tokens` and `dark-tokens`), and the app icon from `web/public/icon-maskable-512.png`.
- [ ] **Step 3:** Run `cd android && ./gradlew :core:test :app:assembleDebug :core:dependencies`. Expected: `BUILD SUCCESSFUL`, and exactly one resolved OkHttp version. If Socket.IO's OkHttp and another clash, use the one `socket.io-client` brings.
- [ ] **Step 4:** Add CI job `android` running `./gradlew :core:test :app:assembleDebug` on JDK 21, actions pinned by commit hash like the other jobs.
- [ ] **Step 5:** Commit `feat(android): empty app that builds`.

### Task 2: What the server sends

**Files:** Create `android/core/src/main/kotlin/io/github/parth2500/huginn/core/{Models.kt,Display.kt}`; test `android/core/src/test/kotlin/.../{ModelsTest.kt,DisplayTest.kt}`.

**Interfaces:** Produces (shapes from `api/src/chat/chat.types.ts`, only the fields used):

- `User(id: Long, username: String, displayName: String?, role: String?)`
- `Message(id, chatId, clientMessageId: String?, sender: User?, kind: String, text: String?, system: SystemEvent?, createdAt: String, editedAt: String?, deleted: Boolean)`
- `ChatState(pinnedAt, pinOrder: Int?, archivedAt, mutedUntil, markedUnread, lastReadMessageId: Long, clearedBeforeMessageId: Long, hiddenAt)`
- `Chat(id, kind, title: String?, members: List<User>, lastMessage: Message?, unreadCount: Int, me: ChatState, receipts: Receipts, lastActivityAt: String)`, `Receipts(deliveredUpTo: Long, readUpTo: Long)`
- `Update(seq: Long, type: String, data: JsonObject)`, `val HuginnJson: Json`
- `chatTitle(chat, meId): String`, `systemText(event, meId, members): String`, `visibleChats(all): List<Chat>`, `tick(messageId: Long, receipts): Tick` with `enum class Tick { SENT, DELIVERED, READ }`

- [ ] **Step 1:** Write failing tests:

```kotlin
@Test fun readsAMessageWithUnknownFields() {
    val m = HuginnJson.decodeFromString<Message>("""{"id":5,"chatId":2,"clientMessageId":"c","sender":{"Id":7,"username":"priya","displayName":"Priya Nair"},"kind":"text","text":"hi","system":null,"createdAt":"2026-12-14T10:00:00.000Z","editedAt":null,"deleted":false,"new":1}""")
    assertEquals(7L, m.sender?.id)
}
@Test fun wordsSystemEventsForTheReader() {
    assertEquals("You created the group “Weekend trek”", systemText(created(actorId = 1), meId = 1, members))
    assertEquals("Priya Nair added you", systemText(added(actorId = 7, userIds = listOf(1)), meId = 1, members))
}
@Test fun listOrderAndTitlesMatchTheWeb() {
    // pinned by pinOrder ascending, then newest activity; archived and hidden left out
    assertEquals(listOf(3L, 1L, 2L), visibleChats(chats).map { it.id })
    assertEquals("Notes to self", chatTitle(selfChat, 1))
    assertEquals("Priya Nair", chatTitle(directChat, 1))
}
@Test fun ticksFollowTheWatermarks() {
    val r = Receipts(deliveredUpTo = 10, readUpTo = 5)
    assertEquals(listOf(Tick.READ, Tick.DELIVERED, Tick.SENT), listOf(5L, 10L, 11L).map { tick(it, r) })
}
```

- [ ] **Step 2:** `./gradlew :core:test` — fails to compile.
- [ ] **Step 3:** Implement; `systemText`, `visibleChats` and `chatTitle` mirror `systemText`, `byListOrder`/`isHidden` and `chatTitle` in `chat-display.ts`.
- [ ] **Step 4:** `./gradlew :core:test` — passes.
- [ ] **Step 5:** Commit `feat(android): server message types`.

### Task 3: Sign in

**Files:** Create `core/.../Auth.kt`; `app/.../{SessionStore.kt,ui/SignInScreen.kt,ui/SignInViewModel.kt}`; test `core/.../AuthTest.kt` (MockWebServer).

**Interfaces:** Produces:

- `serverUrl(input: String): HttpUrl?` (adds `https://`, refuses `http://`, drops any path)
- `data class Session(val server: String, val cookie: String, val userId: Long, val name: String)`
- `AuthClient(http: OkHttpClient)`: `suspend signIn(server: HttpUrl, email: String, password: String): SignInResult` (`Ok(session)`, `Refused(message)`, `Unreachable`); `suspend signOut(session)`
- `SessionStore`: `load(): Session?` (null if it can't be decrypted), `save(session)`, `clear()`; AES-GCM with an Android Keystore key

Server: `POST /api/auth/login {email,password}` returns your profile and sets the cookie; `POST /api/auth/logout`. The cookie is `__Host-huginn_session` behind HTTPS and `huginn_session` without `Secure`: keep whichever `name=value` ends in `huginn_session`.

- [ ] **Step 1:** Write failing tests: `refusesPlainHttp` (`assertNull(serverUrl("http://x.test"))`, `assertEquals("https://x.test/", serverUrl("x.test/public/login").toString())`); `keepsTheCookieFromLogin` (`cookie == "__Host-huginn_session=abc"`, `userId == 1L`); `showsTheServersWordsWhenRefused` (401 body `{"message":"Wrong email or password."}` → `Refused` with that text); `saysUnreachableWhenNothingAnswers`; and in `app`, `unreadableSessionIsSignedOut` (a damaged blob loads as null; keep the cipher behind a parameter so this runs on the JVM).
- [ ] **Step 2:** `./gradlew :core:test` — fails.
- [ ] **Step 3:** Implement. The screen remembers the address and email, disables the button while waiting, and shows "Can't reach that server. Check the address and that Tailscale is on." only for an unreachable `.ts.net` address, "Can't reach that server. Check the address." otherwise.
- [ ] **Step 4:** `./gradlew :core:test :app:assembleDebug` — passes.
- [ ] **Step 5:** Commit `feat(android): sign in`.

### Task 4: The sync engine

**Files:** Create `core/.../{Transport.kt,ChatStore.kt,SyncEngine.kt}`; test `core/.../{Fakes.kt,SyncEngineTest.kt}`.

**Interfaces:** Produces:

- `interface Transport { val events: Flow<ServerEvent>; fun connect(); fun disconnect(); suspend fun request(event: String, data: JsonObject): Result<JsonObject> }` — 10 s ack timeout; `{ok:false,error}` is a failure carrying `error`
- `sealed ServerEvent`: `Hello(protocol: Int, seq: Long)`, `Live(update: Update)`, `Unauthorized`, `Disconnected`
- `interface ChatStore`: `suspend fun <T> transaction(block: suspend () -> T): T`; `lastSeq(): Long?`; `setLastSeq(Long)`; `chats(): Flow<List<Chat>>`; `chat(id)`; `putChats(List<Chat>)`; `removeChat(id)`; `messages(chatId): Flow<List<Stored>>`; `putMessages(List<Message>)`; `removeMessages(ids)`; `clearUpTo(chatId, messageId)`; `putPending(Pending)`; `pending(clientMessageId)`; `failSending()`; `clearSynced()` (keeps pending); `wipe()`
- `Pending(clientMessageId, chatId, text, createdAt, failed: Boolean)`; `Stored = Sent(Message) | Waiting(Pending)`
- `SyncEngine(store, transport, meId: Long, scope)`: `start()`, `stop()`, `open(chatId)`, `close()`, `send(chatId, text)`, `retry(clientMessageId)`, `status: StateFlow<Status>` (`CONNECTING, ONLINE, OFFLINE, SIGNED_OUT, UPDATE_NEEDED`)

Rules (server events in `architecture.md` §4–5):

- On `Hello`: no `lastSeq` → page `chats.list` until `next` is null, then store `hello.seq`. Otherwise page `sync {sinceSeq}` while `hasMore`. `reset` → `clearSynced()`, then load as new, and reload the open chat.
- A live update with `seq > lastSeq + 1` syncs instead of applying. `seq <= lastSeq` is ignored.
- Each update and its `seq` are written in one `transaction`.
- Apply `chat.new`, `chat.removed`, `message.new`, `chat.state`, `receipt`, `message.edited`, `message.deleted`, `message.hidden`; unknown types only advance `seq`.
- `message.new`: replaces a pending row with the same `clientMessageId`; skip the preview and unread change if `lastMessage.id >= message.id` (as `applyMessage` in `chats.store.ts`); unread +1 only if not mine and its chat isn't open; unknown chat → `chat.get`. From others → `chat.delivered {chatId, upTo}`, batched 500 ms per chat.
- `open(chatId)`: `chat.open`, then `chat.read {chatId, upTo: newest}`; a new message in the open chat is read at once. `close()`: `chat.close`.
- `send`: trimmed, non-blank, random UUID `clientMessageId`, store pending, then `message.send`; failure marks it failed. `retry` reuses the id. `start()` calls `failSending()` first.

- [ ] **Step 1:** Write failing tests with `FakeTransport` (records requests, scripts replies) and an in-memory `FakeStore`:

| Test | Asserts |
|---|---|
| `firstConnectLoadsEveryPageAndKeepsSeq` | both pages stored; `lastSeq == hello.seq` |
| `reconnectSyncsFromLastSeq` | request `sync {sinceSeq: 40}`; `lastSeq` = the reply's `seq` |
| `resetDropsTheCacheButKeepsUnsent` | old message gone, chats reloaded, pending row remains |
| `aGapSyncsInsteadOfApplying` | live `seq` 43 after 41 → one `sync {sinceSeq: 41}` |
| `aNewMessageCountsOnlyWhenNotLooking` | closed chat unread 1; open chat unread 0 and `chat.read` sent |
| `theSameNewMessageTwiceCountsOnce` | unread stays 1 |
| `timeoutThenRetryIsOneMessage` | both sends carry the same `clientMessageId`; after `message.new` there is exactly one row |
| `unauthorizedSignsOut` | `status == SIGNED_OUT`, `disconnect` called, store not wiped |
| `anUnknownProtocolAsksForAnUpdate` | `status == UPDATE_NEEDED`, no requests |
| `stopDisconnects` | `disconnect` called, `status == OFFLINE` |

- [ ] **Step 2:** `./gradlew :core:test` — fails.
- [ ] **Step 3:** Implement. Server events are handled one at a time, in order, on one coroutine.
- [ ] **Step 4:** `./gradlew :core:test` — passes.
- [ ] **Step 5:** Commit `feat(android): sync engine`.

### Task 5: The chat list

**Files:** Create `app/.../{HuginnApp.kt,net/SocketTransport.kt,data/{Database.kt,RoomStore.kt},ui/{ChatsScreen.kt,YouScreen.kt,Navigation.kt}}`; test `app/src/test/.../SocketOptionsTest.kt`.

**Interfaces:** Consumes Tasks 2–4. Produces `SocketTransport(session: Session): Transport`, `RoomStore(db): ChatStore`, `HuginnApp.engine: SyncEngine?` (one per signed-in session), route `chat/{chatId}`.

- [ ] **Step 1:** Write the failing test `socketSendsTheCookieAndNoOrigin`: `socketOptions(session).extraHeaders` has `Cookie` = `[session.cookie]` and no `Origin`; `path == "/socket.io"`. Run `./gradlew :app:testDebugUnitTest` — fails.
- [ ] **Step 2:** Implement the transport (WebSocket first, automatic reconnect), Room tables `chat`, `message`, `pending`, `meta`, and the `ProcessLifecycleOwner` hook: `engine.start()` on start, `engine.stop()` on stop.
- [ ] **Step 3:** Chats screen: title, preview (`systemText` for system messages), time, unread badge, pinned and muted marks, a strip reading "Connecting…" or "No connection" over the cached list, empty text "No chats yet. Start one on the web for now." Bottom bar Chats and You. You: your name and Sign out, which calls `signOut`, clears the session and wipes the database. Signing in as a different user than the database's also wipes it.
- [ ] **Step 4:** `./gradlew :core:test :app:testDebugUnitTest :app:assembleDebug` — passes.
- [ ] **Step 5:** On the phone (`adb install -r app/build/outputs/apk/debug/app-debug.apk`): sign in, see the same chats as the web; airplane mode, reopen, list still there.
- [ ] **Step 6:** Commit `feat(android): chat list`.

### Task 6: The chat screen

**Files:** Create `app/.../ui/{ChatScreen.kt,ChatViewModel.kt}`; modify `core/.../SyncEngine.kt`; test `core/.../SyncEngineTest.kt`.

**Interfaces:** Consumes `engine.open/close/send/retry`, `tick()`. Produces `SyncEngine.older(chatId): Boolean` (`messages.page {chatId, before}`; returns `hasMore`).

- [ ] **Step 1:** Write failing test `olderPagesFromTheOldestStored`: request `before` = smallest stored id; returns the reply's `hasMore`. Run — fails.
- [ ] **Step 2:** Implement `older`. Screen: newest at the bottom, day dividers, sender names in groups, system lines, "This message was deleted", "edited" mark, ticks on your own, "Sending…", "Not sent · Retry", composer (max height 5 lines) above the keyboard, Back returns to the list. The composer is off with a reason when you may not send (`left`/`removed`, or admins-only group): add `status` to `ChatState` and `send` to `Chat.policies` as needed, following `chat-room.component.ts`.
- [ ] **Step 3:** `./gradlew :core:test :app:assembleDebug` — passes.
- [ ] **Step 4:** On the phone against a web browser: messages both ways, ticks go ✓ → ✓✓ → read colour, a send in airplane mode shows Retry and then arrives once.
- [ ] **Step 5:** Commit `feat(android): chat screen`.

### Task 7: Push for Android devices (API)

**Files:** Create `api/src/notifications/{device-token.entity.ts,device-sender.ts}`, `api/src/database/migrations/1797300000000-DeviceTokens.ts`. Modify `notifications.{controller,service,module}.ts`, `chat/chat.gateway.ts` (`notify`), `database/data-source.ts`, `api/test/notifications.e2e-spec.ts`, `docker-compose.prod.yml`, `.env.prod.example`, `README.md`.

**Interfaces:** Produces:

- `PUT /api/notifications/device {token}` → 204; `DELETE` the same → 204
- table `device_token(id, userId, sessionId, token unique, createdAt)`, both foreign keys `ON DELETE CASCADE`
- `abstract class DeviceSender { abstract get enabled(): boolean; abstract send(token: string, data: Record<string,string>): Promise<PushOutcome> }`; `FcmSender` uses FCM HTTP v1 with `android.priority: "HIGH"`, data-only, an OAuth token signed with `jose` from the service account and cached until near expiry
- env `FIREBASE_SERVICE_ACCOUNT`: base64 of the service-account JSON; unset = off
- data: `chatId`, `messageId`, `title?`, `body?`, `sound` (`"true"`/`"false"`)

- [ ] **Step 1:** Write failing e2e tests with a `FakeDeviceSender`: a member with a device and no socket is pushed once with the data above; the same member with a socket open is not; after `POST /api/auth/logout` is not; a muted chat is not; a `gone` token is deleted; previews off omits `title` and `body`; devices are pushed even when Web Push is off.
- [ ] **Step 2:** `cd api && pnpm test:e2e notifications` — fails.
- [ ] **Step 3:** Implement. `notify` must no longer return early when `push.publicKey` is null: each channel has its own guard.
- [ ] **Step 4:** `pnpm lint && pnpm build && pnpm test && pnpm test:e2e` — passes.
- [ ] **Step 5:** Commit `feat(api): notify Android devices`.

### Task 8: Notifications on the phone

Needs the owner: a Firebase project with this app id, `google-services.json` in `android/app/`, and the service account in `.env.prod`.

**Files:** Create `app/.../push/{PushService.kt,Notifications.kt}`; modify `app/build.gradle.kts`, `AndroidManifest.xml`, `YouScreen.kt`; test `app/src/test/.../NoticeTest.kt`.

**Interfaces:** Consumes Task 7. Produces `notice(data: Map<String,String>): Notice?` (`Notice(chatId: Long, title: String, body: String, sound: Boolean)`).

- [ ] **Step 1:** Write failing tests: `readsAPush`; `noPreviewSaysNewMessage` (no `title`/`body` → "Huginn", "New message"); `junkIsIgnored` (no `chatId` → null). Run — fails.
- [ ] **Step 2:** Apply `com.google.gms.google-services` only `if (file("google-services.json").exists())`; skip all Firebase calls when `FirebaseApp.getApps(context)` is empty. Register the token after sign-in and on `onNewToken`. One notification per chat (id = chat id), channels "Messages" and "Messages (silent)", tap opens `chat/{chatId}`, opening a chat cancels its notification, sign-out deletes the token.
- [ ] **Step 3:** Ask `POST_NOTIFICATIONS` (Android 13+) after first sign-in. If refused, You shows "Notifications are off" with a button to system settings.
- [ ] **Step 4:** Move `google-services.json` aside: `./gradlew :app:assembleDebug` still passes. Restore it; `:app:testDebugUnitTest` passes.
- [ ] **Step 5:** On the phone: app closed → notification, tap opens the chat; app just backgrounded → notification; permission refused → the rest works.
- [ ] **Step 6:** Commit `feat(android): notifications`.

### Task 9: A release you can keep installed

**Files:** Modify `app/build.gradle.kts`, `android/.gitignore`, `README.md`, `docs/huginn/{roadmap.md,decisions.md,architecture.md}`, `docs/huginn/android-design.md`.

- [ ] **Step 1:** Create a key with `keytool` in `~/.huginn-keys/` (outside the repo); `android/keystore.properties` points at it. Without that file, release builds are unsigned and CI still passes. Tell the owner to back up the key and its password.
- [ ] **Step 2:** `./gradlew :app:assembleRelease`, then `apksigner verify --print-certs` — one signer. Install on the phone.
- [ ] **Step 3:** On the phone, check TalkBack reads the list, a message and the composer; check light, dark and large font.
- [ ] **Step 4:** Docs: how to build and install; decision "native Android in Kotlin, messages cached on the phone"; `architecture.md` §8 gains the device channel; #52 moves ahead of Phase 2; server-side message retention listed as an open question.
- [ ] **Step 5:** Commit `docs(android): build and install`. Before any push, `git grep` the branch for the machine and tailnet names in `HUGINN_URL` (`.env.prod`): no matches.
