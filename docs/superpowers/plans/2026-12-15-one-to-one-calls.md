# One-to-one audio calls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two Android phones on the owner's Tailscale network can ring each other and talk, with call history in the chat.

**Architecture:** Signalling rides the existing Socket.IO gateway; a `CallsService` owns call state and the rules; voice is WebRTC phone to phone with no ICE servers. Firebase push wakes a closed app. The mockup screens already exist and get real state.

**Tech Stack:** NestJS, TypeORM, Postgres, Vitest e2e; Kotlin, Compose, `io.getstream:stream-webrtc-android`, Firebase Messaging.

**Spec:** `docs/superpowers/specs/2026-12-15-one-to-one-calls-design.md`

## Global Constraints

- Audio only, one-to-one, Android to Android. No relay, no STUN/TURN, no third-party service.
- Ring timeout 45 s (`missed`); both peers gone for 30 s ends the call; one call per person (`busy`).
- A refused call always answers `Can't call this person.` (never says why: blocked, policy, not a contact).
- "Who can call me": `everyone | contacts | nobody`, default `contacts`.
- History lines: `Missed call`, `Declined call`, `Call · m:ss` written as system messages in the direct chat.
- API tests: only the spec being worked on while building; the full e2e suite once before the commit.
- Ponytail: smallest complete change. Unbuilt things say "later" and call `notYet(context)`.

## Review Focus

- Caller hangs up while it still rings: callee's screen and push notification disappear, history says `Missed call`.
- Both people call each other at the same moment: one call wins, the other gets `busy`, not two calls.
- Callee's app killed and socket gone: push rings it; accepting connects once the app has reconnected.
- Callee declines or ignores while the caller's phone is locked or the app was closed: caller sees an end reason.
- Microphone permission denied: the call ends with a clear message, never silence.
- A blocked or "nobody" callee never sees a ring, and the caller cannot tell which rule applied.

---

### Task 1: Call rules and history on the server

**Files:**
- Create: `api/src/chat/entities/call.entity.ts`, `api/src/chat/calls.service.ts`, `api/src/database/migrations/1797400000000-Calls.ts`
- Modify: `api/src/chat/chat.module.ts`, `api/src/database/data-source.ts`, `api/src/chat/chat.types.ts` (`Privacy.callPolicy`, `SystemEvent` gains `call.ended`), `api/src/chat/chats.service.ts` (`privacyOf`/`setPrivacy` carry `callPolicy`), `api/src/user/entities/user-settings.entity.ts`
- Test: `api/test/calls.e2e-spec.ts`

**Interfaces:**
- Produces: `CallsService.start(callerId: number, calleeId: number): Promise<CallDto>`, `accept(userId, callId)`, `decline(userId, callId)`, `end(userId, callId)`, `expire(callId)`, each returning `{ call: CallDto; changed: boolean }`; `CallDto = { id: number; chatId: number; callerId: number; calleeId: number; state: 'ringing' | 'active' | 'ended'; reason: 'completed' | 'declined' | 'missed' | 'busy' | 'failed' | null; startedAt: string; answeredAt: string | null; endedAt: string | null }`. Rule failures throw `ChatRuleError("Can't call this person.")`.
- `call.ended` system event: `{ type: 'call.ended'; callId: number; callerId: number; reason: CallDto['reason']; seconds: number }`.

- [ ] **Step 1: Write failing tests** in `calls.e2e-spec.ts` (call the service through the gateway helper `ask(socket, 'call.start', ...)` once Task 2 exists; for this task test the service directly via `app.get(CallsService)`): `starts a call between contacts`, `refuses a stranger, a blocked caller and a nobody callee with the same message`, `second call while ringing is busy`, `ending writes "Call · m:ss" into the direct chat`, `a ringing call that nobody answers becomes missed after the timeout (CALL_RING_MS=300)`.
- [ ] **Step 2: Run** `npx vitest run --config vitest.e2e.config.mts test/calls.e2e-spec.ts`. Expected: FAIL (service missing).
- [ ] **Step 3: Implement** the entity (table `call`: id, chatId, callerId, calleeId, state, reason, startedAt, answeredAt, endedAt), the migration, and `CallsService`. Contact = shared active direct chat (reuse the check `mayAdd` uses). Timeouts come from `CALL_RING_MS` (default 45000) and `CALL_GONE_MS` (default 30000) read at call time. Ending writes the system message and updates `chat.lastMessageId` the way `createGroup` does.
- [ ] **Step 4: Run** the spec. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "API: call rules and history"`.

### Task 2: Gateway events and push

**Files:**
- Modify: `api/src/chat/chat.gateway.ts` (handlers `call.start|accept|decline|end|signal`, emits `call.incoming|state|signal`, `settings.update` accepts `callPolicy`), `api/src/notifications/notifications.service.ts` (a `callNotice` helper for the push data)
- Test: `api/test/calls.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1's `CallsService`.
- Produces: socket events as in the spec. `call.incoming { call: CallDto; from: { id: number; name: string } }` goes to the callee's channel; `call.state { call: CallDto }` to both; `call.signal { callId: number; data: unknown }` only to the other person in the call. Push data for a ringing call: `{ type: 'call', callId, name }`; ending the call sends `{ type: 'call.end', callId }` so the phone clears its notification.

- [ ] **Step 1: Write failing tests:** `callee gets call.incoming and both get call.state on accept`, `signal is relayed to the other side only, and only for an active or ringing call`, `a non-participant cannot signal or end a call`, `settings.update callPolicy nobody makes call.start fail with the generic message`, `a push of type call is sent when the callee has no socket` (use the fake `DeviceSender` the e2e suite already provides).
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement** the handlers on the pattern of `onGroupRole` (`this.group(socket, ...)`); room membership checks by `callerId`/`calleeId`; a timer map keyed by call id for ring and gone timeouts, cleared when the call ends; on disconnect of both peers start the `CALL_GONE_MS` timer.
- [ ] **Step 4: Run** the spec. Expected: PASS.
- [ ] **Step 5: Run the full e2e suite and lint once**, then commit `git commit -m "API: call signalling and push"`.

### Task 3: Core models, engine and history text (Android, plain Kotlin)

**Files:**
- Modify: `android/core/.../Models.kt` (`Call`, `Privacy.callPolicy`, `SystemEvent.CallEnded`), `Transport.kt` (`ServerEvent.CallIncoming | CallState | CallSignal`), `SyncEngine.kt`, `Display.kt` (`systemText` for `call.ended`, `callLine`)
- Test: `android/core/src/test/.../DisplayTest.kt`, `SyncEngineTest.kt`

**Interfaces:**
- Produces: `SyncEngine.calls: StateFlow<CallState?>` where `CallState(call: Call, peer: User, incoming: Boolean)`; `suspend fun startCall(userId: Long): Result<Unit>`, `acceptCall()`, `declineCall()`, `endCall()`, `sendSignal(data: JsonElement)`; `val signals: SharedFlow<JsonElement>`; `suspend fun setCallPolicy(value: String): Result<Privacy>`.

- [ ] **Step 1: Write failing tests:** `systemText renders "Missed call", "Declined call" and "Call · 4:05"`, `an incoming call event sets calls.value with incoming=true`, `state ended clears calls.value`, `signal events reach signals`.
- [ ] **Step 2: Run** `./gradlew :core:test`. Expected: FAIL.
- [ ] **Step 3: Implement** on the existing `ServerEvent` handling in `SyncEngine`.
- [ ] **Step 4: Run** `./gradlew :core:test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Android core: calls"`.

### Task 4: Spike, voice over Tailscale (decides the rest)

**Files:**
- Modify: `android/app/build.gradle.kts` (add `io.getstream:stream-webrtc-android`, permissions `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`)
- Create: `android/app/src/main/java/io/github/parth2500/huginn/call/CallSession.kt`

**Interfaces:**
- Produces: `class CallSession(context: Context, engine: SyncEngine, scope: CoroutineScope)` with `fun start(initiator: Boolean)`, `fun setMuted(on: Boolean)`, `fun setSpeaker(on: Boolean)`, `fun close()`, `val state: StateFlow<Link>` where `Link = Connecting | Connected | Failed(reason: String)`. One audio track, no ICE servers, offer and answer and candidates go through `engine.sendSignal`, answers arrive on `engine.signals`.

- [ ] **Step 1: Implement** `CallSession` and a throwaway button that places a call to `callbuddy` using Tasks 1 to 3.
- [ ] **Step 2: Install on both phones** (`ANDROID_SERIAL=192.168.1.5:34995` and `192.168.1.10:44527`, `./gradlew :app:installRelease`), call from one to the other, say a word, check the other phone hears it.
- [ ] **Step 3: If the link stays `Connecting`:** log the gathered candidates; if no `100.x` address appears, set `PeerConnectionFactory.Options().networkIgnoreMask = 0` (VPN adapters are ignored otherwise) and retry. If it still fails, stop and report.
- [ ] **Step 4: Commit** `git commit -m "Android: call session over Tailscale"`.

### Task 5: Screens, permissions, ringing

**Files:**
- Create: `android/app/.../call/CallService.kt` (foreground service holding the `CallSession`), `call/CallNotifications.kt`
- Modify: `AndroidManifest.xml` (service with `foregroundServiceType="microphone"`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `USE_FULL_SCREEN_INTENT`), `push/PushService.kt` (types `call` and `call.end`), `ui/MockupPages.kt` (`CallScreen` takes real state and timer), `ui/ChatScreen.kt` (call button starts a call), `ui/Navigation.kt` (shows the call screen over everything when `engine.calls` is set), `ui/PrivacyScreens.kt` ("Who can call me" row becomes real), `ui/CallsScreen.kt` (feed from `call.ended` messages, no sample data)

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces: `CallScreen(state: CallState, link: Link, seconds: Int, muted: Boolean, speaker: Boolean, onAccept, onDecline, onEnd, onMute, onSpeaker)`.

- [ ] **Step 1: Write failing tests** (JVM, in `Display`/engine tests where possible): `callLine formats seconds as m:ss`, `calls feed builds rows from call.ended messages and marks missed ones`.
- [ ] **Step 2: Implement** the service and notification (full-screen intent with Accept and Decline actions; cancelled on `call.end` push or a socket `ended`). Ask for `RECORD_AUDIO` before starting or accepting; if denied, end with the line "Microphone access is needed for calls."
- [ ] **Step 3: Wire** the screens: ringing shows "Calling…" or "Incoming voice call", connecting shows "Connecting…", active shows the timer, failure shows the reason and a Close button.
- [ ] **Step 4: Run** `./gradlew :core:test :app:testDebugUnitTest`. Expected: PASS.
- [ ] **Step 5: Two-phone test** on the Pixel and the Galaxy A26: call with both apps open; call with the callee's app swiped away; decline; no answer for 45 s; caller cancels while ringing; mute; speaker; mic permission denied. Note each result.
- [ ] **Step 6: Commit** `git commit -m "Android: calls"`.

### Task 6: Docs and ship

**Files:** Modify `docs/huginn/roadmap.md` (Phase 6 row: one-to-one done for Android on a tailnet, relay and web later; link this plan), `docs/huginn/product-spec.md` §11 (Android, tailnet only), issue #38 comment.

- [ ] **Step 1: Update the docs and comment on #38** (do not close it: no relay, no web).
- [ ] **Step 2: Rebuild the prod API** (`podman compose -f docker-compose.prod.yml --env-file .env.prod up -d --build --no-deps api`, then stop the podman socket), re-run the two-phone check against it.
- [ ] **Step 3: Open the PR, merge only when every check is green.**
