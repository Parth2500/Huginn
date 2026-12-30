<div align="center">

<img src="docs/brand/logos/huginn-mark.svg" alt="" width="96" height="96">

# Huginn

**A self-hosted, real-time messenger for the web and Android, built on Angular, NestJS and PostgreSQL.**

[![CI](https://github.com/Parth2500/Huginn/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Parth2500/Huginn/actions/workflows/ci.yml)

[Quick start](#quick-start) · [Features](#features) · [Architecture](#architecture) · [Host it](docs/hosting.md) · [Roadmap](#roadmap)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-dark.webp">
  <img src="docs/images/desktop-light.webp" alt="Huginn on a desktop: the chat list on the left, and a group chat with replies, reactions, read ticks and someone typing" width="860">
</picture>

</div>

Huginn is named after the raven that brings Odin the news. It has direct chats, groups and voice
calls, and people find each other by username, never by email or phone number.

> [!WARNING]
> Huginn is a portfolio project in development. It has had no independent security review, and its
> chats are **not end-to-end encrypted yet**: whoever runs the server can read them.

## Features

| Area | What you get |
|---|---|
| **Messages** | Replies with quotes, reactions, editing, delete for everyone, sent, delivered and read ticks, typing, drafts, simple formatting, saved messages, notes to self |
| **Groups** | Owners, admins and members, invite links, announcement-only groups, group settings |
| **Calls** | One-to-one voice calls, with a call history |
| **Chat list** | Pin, archive, mute, mark unread, filters, bulk actions, search for people and chats, search inside a chat |
| **Privacy** | Message requests from strangers, blocking, control over last seen, photo and read receipts, data export, account deletion |
| **Notifications** | Web Push and Android push, mute per chat, do not disturb, quiet hours |
| **For whoever runs it** | Rate limits, reports to moderators, Prometheus metrics, backup and restore scripts |

Saved messages and reporting are only on the web so far.

## Made for the phone too

The web app works at phone width, in light and dark. There is also a native Android app, written in
Kotlin with Jetpack Compose. These are the web app on a phone:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-list-dark.webp">
    <img src="docs/images/phone-list-light.webp" alt="The chat list on a phone, with unread counts and a bottom bar" width="270">
  </picture>
  &nbsp;&nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-chat-dark.webp">
    <img src="docs/images/phone-chat-light.webp" alt="A group chat on a phone, with a quoted reply and reactions" width="270">
  </picture>
</p>

## Built to be reliable

- **Nothing is lost offline.** Messages wait on the device and go out in order when the connection returns.
- **A retry never sends twice.** Every message carries its own id, so the server recognises a repeat.
- **Every device catches up.** Each one asks only for the changes it missed.
- **Tested end to end.** CI runs API tests against a real PostgreSQL, browser tests between several
  signed-in people, the Android tests, and a backup and restore.
- **Measured at scale.** [Scaling to a million users](docs/SCALING.md) shows what breaks first, with numbers.

## Quick start

You need Docker or Podman.

```sh
git clone https://github.com/Parth2500/Huginn.git && cd Huginn
docker compose up
```

Open http://localhost:4200 and create an account. To see messages arrive live, create a second
account in a private window, search for the first one by username and say hello. The first message
waits under *Message requests* until it is accepted.

The [development guide](docs/development.md) covers running it without containers, building the
Android app, push notifications, tests, and sign-in with
[Heimdall](https://github.com/Parth2500/Heimdall), a separate OpenID Connect provider.

## Architecture

```mermaid
flowchart LR
    web["Web app (Angular)"] -->|"REST + Socket.IO"| api
    android["Android app (Kotlin)"] -->|"REST + Socket.IO"| api
    web <-.->|"call audio (WebRTC)"| android
    subgraph huginn["Huginn server"]
        api["API (NestJS)"]
    end
    api --> db[("PostgreSQL")]
    api -->|"notifications"| push["Web Push and Firebase"]
    api -.->|"optional sign-in (OIDC)"| heimdall["Heimdall"]
```

Every change a person should see goes into an update log in PostgreSQL and is then pushed live. A
device that was away asks for everything after the last change it saw.

**Stack:** Angular 22, NestJS 12, Socket.IO, TypeORM, PostgreSQL, Kotlin, Jetpack Compose.

| Path | Content |
|---|---|
| `web/` | The Angular app, with component and browser tests |
| `api/` | The NestJS API and socket gateway, with unit and end-to-end tests |
| `android/` | The native Android app |
| `docs/` | Product spec, design, architecture, guides and brand |
| `scripts/` | Backup, restore and their test |

## Documentation

| Read this | To learn |
|---|---|
| [Development guide](docs/development.md) | How to run, configure and test Huginn |
| [Hosting guide](docs/hosting.md) | How to put it on a server, back it up, name moderators and read metrics |
| [Product spec](docs/huginn/product-spec.md) | Every feature, its rules and edge cases |
| [Architecture](docs/huginn/architecture.md) | Data model, realtime protocol, sync, notifications and encryption |
| [Decisions](docs/huginn/decisions.md) | The key choices, and why |
| [UX design](docs/huginn/ux-design.md) and [mockups](docs/mockups/README.md) | Screens, menus and states |
| [Design system](DESIGN.md) and [brand](docs/brand/README.md) | Colours, type, components and the logo |
| [Scaling](docs/SCALING.md) | What breaks at a million users, with measurements |

## Roadmap

Nothing is released yet. Each phase becomes a release, in this order:

| Release | Scope | Status |
|---|---|---|
| v0.1.0 Core messenger | Chats, groups, search, notifications, privacy, voice calls | Built, final checks |
| v0.2.0 Expression | Pinned messages, forwarding, mentions, polls | In progress |
| v0.3.0 End-to-end encryption | Encrypted chats (MLS), linked devices, verification, encrypted backup | In progress, switched off |
| v0.4.0 Media and files | Encrypted photos, videos, files and voice notes | Planned |
| v1.0.0 Production | Security review, scale and load tests | Partly built |
| v1.1.0 Group calls | Group voice calls | Planned |

The [release plan](https://github.com/Parth2500/Huginn/issues/122) and the
[full roadmap](docs/huginn/roadmap.md) have the details.

## Third-party code

The Android app includes [thinking-orbs](https://github.com/yogesharc/thinking-orbs) (MIT) for its
loading indicators. It comes from JitPack and is pinned by checksum in
`android/gradle/verification-metadata.xml`: after changing its version, update the checksums there.
