# Android app: first version (approved 2026-12-14)

Epic [#52](https://github.com/Parth2500/Huginn/issues/52). Written 2026-12-14.

## Why

A real Android app instead of a wrapped web page. The web app stays, installed or in a browser.

## Goals

- Sign in, see your chats, open one, send and receive live.
- A notification for a new message with the app closed; tapping it opens the chat.
- Looks like Huginn: the same colours, type and bottom bar as the phone layout.
- Messages are kept on the phone and can be read offline. The aim is for the phone, not the
  server, to be where history lives (see "Where messages live").

## Not in the first version

Creating accounts, Heimdall sign-in, starting a new chat, groups management, search, profile
editing, settings, photo upload, reply, edit, delete, encryption, iPhone.
The web app does the ones that exist today. Each comes later as its own step.

## Approaches

| Approach | Trade-off |
|---|---|
| **Kotlin + Jetpack Compose** (chosen) | Most native feel, best notification and background support. Android only for now |
| Flutter (used by Roundelay) | iPhone from the same code, but draws its own controls |
| A wrapper around the web app | Least work, but not the native app wanted |

iPhone stays possible: networking and data code goes in a plain Kotlin module that could move
to Kotlin Multiplatform. Nothing is built for it now.

## Shape

```
android/
  core/   plain Kotlin, no Android imports: API and socket client, message and chat types, state
  app/    Compose screens, notifications, secure storage
```

- **HTTP:** OkHttp. **Live:** the Socket.IO Java client. **JSON:** kotlinx.serialization.
- **Sign-in:** the API's existing session cookie, kept encrypted with a key in the Android
  Keystore. No API change: requests without an `Origin` header are already accepted.
- **Server address:** typed on the sign-in screen, HTTPS only, remembered. Moving to a domain
  needs no new build.
- **Protocol:** architecture.md §4. The app checks `hello.protocol` and asks you to update on
  a version it doesn't know.

## Screens

1. **Sign in:** server address, email, password.
2. **Chats:** the list with unread counts, and a bottom bar with Chats and You. People joins when
   starting a chat does.
3. **Chat:** messages, delivery and read ticks, and the composer. System messages are worded.
4. **You:** your name and Sign out.

Every screen has loading, empty, offline and error states, light and dark, and TalkBack labels.

## Behaviour

- A local database (Room) holds chats and messages. The screens read from it, and the network
  writes into it. Reconnecting catches up with `sync { sinceSeq }` (architecture.md §5).
- A message that fails to send stays on screen with Retry, and reuses its `clientMessageId`,
  so it can't arrive twice. Unsent messages are kept in the database.
- Opening a chat marks it read, as on the web.

## Notifications

A native app can't use Web Push, so this is the one server change:

- The API stores a Firebase device token against the session; signing out removes it.
- A Firebase sender sits beside the Web Push one, with the same rules about who is told.
- Needs a Firebase project (yours to create). Its service-account key is an environment secret,
  and `google-services.json` is git-ignored because the repo is public.
- The app disconnects when it goes to the background: the server only pushes to sessions with
  no open connection.
- Google can read the sender's name and message preview in a push. Accepted by the owner
  (2026-12-14): end-to-end encryption (Phase 2) replaces the preview with ciphertext.
- Push goes through Google, so it arrives even when Tailscale is off. Opening the message
  still needs Tailscale while Huginn is hosted on this PC.

## Where messages live

Owner's direction (2026-12-14): later, messages stay on the phone and not on the server. Today
the server keeps every message, and the plan up to now keeps ciphertext there from Phase 2.
Changing that is a separate design, still to be decided: when the server may delete a message,
what a second device or the web app gets, and how a lost phone is restored. Nothing on the
server changes in this first version. Android's own cloud backup is turned off for the app, so
history isn't copied to Google Drive; a backup of our own comes later.

## Testing

- JVM unit tests for `core`: reading server messages, send and retry, reconnect.
- API end-to-end tests for the device token and who gets notified.
- A CI job that builds the app and runs its tests.
- By hand on a real phone over wireless debugging.

## Calls made here, to check

- **App id:** `io.github.parth2500.huginn`. It can't change once people install it.
- **Android 10 or newer** (minimum SDK 29).
- **Signing key** kept outside the repo. You back it up: without it, no updates.
- **Order:** this moves #52 ahead of Phase 2, so encryption will be built in both apps.

## Left to the builder

Screen state handling, navigation library, how the Firebase HTTP call is made, and the Gradle
layout inside `android/`.
