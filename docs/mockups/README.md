# Mockups: screens and flow

Static HTML mockups of where Huginn's interface could go: phone and desktop, dark and light. They
are design references, not production code. No build step uses them.

**Status:** a proposal (2026-12-14). `/DESIGN.md` still describes the app as built, and
[ux-design.md §11](../huginn/ux-design.md#11-proposed-changes-from-the-mockups) lists where the
mockups differ from it.

## Open the mockups

Open `index.html` in a browser. It lists each screen with a light and a dark version. Some
controls link to the next screen in the flow.

## Layout

| Path | Content |
|---|---|
| `index.html` | List of all screens, grouped by flow. |
| `pages/*.html` | One page for each screen. A `-Light` suffix marks the light version. |

## Flows

| Group | Screens |
|---|---|
| Getting in | First screen, sign-up (email and password, username, name and photo, notifications), log in, wrong password, forgot password, Heimdall username, desktop sign-in. |
| Home | Chats, group chat, search, group info, People, settings, Calls, desktop. |
| Chat list | New message, new group, menus, selection, delete, message requests, archived, empty and offline. |
| Conversation and calls | Direct chat, message actions and info, search in chat, attach, calls, blocked and removed states, select and forward. |
| People and settings | Profile, add people, group settings, media, privacy, notifications, appearance, storage, devices, account. |
| Desktop | No chat selected, group info, right-click menu, search, profile, settings, calls. |

Flow map: [flow.md](flow.md). A one-off [FigJam copy](https://www.figma.com/board/PxpmJGiH7pgJzaV5A3SVp2)
from 2026-12-14 is not kept up to date.

## Differences from production

- The mockups load Figtree from Google Fonts. The app serves its own copy.
- All names, messages, dates and counts are example data.
- Many screens show features that do not exist yet, among them calls, attachments, forward,
  forgot password, media, storage and the devices list. The
  [roadmap](../huginn/roadmap.md) says what is built.

## Source

The pages were exported from a design canvas: https://claude.ai/artifact/CT5Phf9E5e3kR1B8Cas8wh
(private to its owner). To change a screen, change it on the canvas and export it again.
