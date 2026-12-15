# One-to-one audio calls (Android first)

Approved in conversation on 2026-12-15 ("yes, go with the design, lets complete the call function").

## Intent

Let the 5 to 10 people on the owner's Tailscale network ring each other from the Android app and talk.
Not a public launch: no relay, no public address.

## Goals

- Audio-only call between two Android phones that are contacts.
- Rings when the app is closed (Firebase push) and when it is open (the chat socket).
- Calls appear in the chat as "Missed call" and "Call · 4 min", and in the Calls tab.
- "Who can call me" in Privacy (Everyone, Contacts, Nobody) and blocking stop calls.

## Non-goals

Video, group calls, the web client, a relay (coturn), public STUN servers, call encryption beyond what
WebRTC does between the two phones, a "relay only" privacy option, call waiting, call transfer.

## Anti-goals

A call that rings forever, a ringing phone for someone who blocked you, voice sent to a third party,
a call that stays "active" on the server after both phones are gone.

## Approaches considered

1. **WebRTC with signalling on the existing chat socket (chosen).** The two phones exchange offer,
   answer and ICE candidates through the server; voice goes phone to phone over Tailscale. Least new
   infrastructure, and the socket already knows who is online.
2. A separate signalling service. More moving parts for no gain at this size.
3. A hosted calls SDK. Sends voice metadata to a third party and adds a dependency we cannot self-host.

## Design

**Library.** A maintained Google WebRTC build for Android (`io.getstream:stream-webrtc-android`), one
audio track, Opus, no video. Builder's call; swap if a better-maintained one exists.

**Network.** No ICE servers at all: each phone offers its host candidates, which include the Tailscale
address. First task is a spike that proves two phones connect and carry audio this way; if Android's
WebRTC ignores the Tailscale interface, the fix is to enable VPN adapters in the factory options.

**Signalling (socket events).** Client to server: `call.start {userId}`, `call.accept {callId}`,
`call.decline {callId}`, `call.end {callId}`, `call.signal {callId, data}`. Server to client:
`call.incoming`, `call.state {callId, state}`, `call.signal`. States: `ringing`, `active`, `ended` with a
reason (`completed`, `declined`, `missed`, `busy`, `failed`).

**Server rules.** Callee must be a contact (a shared active direct chat), must not have blocked the
caller, and their "Who can call me" must allow it; otherwise `call.start` answers the same generic
"Can't call this person." Only one call per person at a time (`busy`). A ringing call times out after
45 seconds as `missed`. A call whose peers both disconnect ends after 30 seconds. All of it is checked on
the server; the app only mirrors it.

**Persistence.** A `call` table: id, caller, callee, chat, state, startedAt, answeredAt, endedAt, reason.
Ending a call writes a system message into the direct chat (`Missed call`, `Declined call`,
`Call · m:ss`), so history rides the normal sync. The Calls tab reads calls from the chat messages.

**Ringing.** If the callee has a socket, `call.incoming` goes there. Always also send a high-priority
data push (type `call`) with caller name and call id, so a closed or dozing app wakes. The app shows a
full-screen incoming-call notification with Accept and Decline, a foreground service while a call is
active, and asks for the microphone permission on first call. A push for a call that has already ended
shows nothing.

**Screens.** The Calling, Incoming and In call screens already exist from the mockups. They get real
state: ringing, connecting, a running timer, mute, speaker, end, and an error line.

**Privacy page.** "Who can call me" becomes a real setting stored with the other privacy settings.

## Risks

- Tailscale path may not be picked by WebRTC (spike first).
- Android 14+ limits full-screen notifications; the user must allow them.
- Push needs the Firebase service account on the server (an environment secret the builder cannot see);
  without it calls ring only while the app is open.
- Samsung battery limits can delay push; test on the Galaxy A26.

## Left to the builder

Exact library version, notification channel names, audio routing details, DB migration naming.
