---
name: Huginn
description: A conventional three-pane messenger built to the finish of Telegram Web and Discord, with live socket state on show.
colors:
  conversation-tint: "#eef1f6"
  conversation-dot: "rgba(71, 85, 105, 0.09)"
  surface: "#ffffff"
  surface-raised: "#f6f7fb"
  ink: "#0f172a"
  ink-muted: "#475569"
  hairline: "#e2e8f0"
  hairline-strong: "#cbd5e1"
  indigo: "#4f46e5"
  indigo-deep: "#4338ca"
  indigo-wash: "#eef2ff"
  indigo-ink: "#3730a3"
  on-indigo: "#ffffff"
  on-indigo-muted: "#e0e7ff"
  slate-rail: "#1e293b"
  slate-rail-raised: "#273449"
  slate-rail-line: "#334155"
  slate-rail-text: "#f1f5f9"
  slate-rail-text-muted: "#a7b4c7"
  danger: "#b91c1c"
  danger-wash: "#fef2f2"
  online: "#16a34a"
  link: "#4f46e5"
  success: "#15803d"
  warning: "#b45309"
  night-ground: "#0b1220"
  night-surface: "#121b2d"
  night-surface-raised: "#18233a"
  night-ink: "#e8ecf3"
  night-ink-muted: "#a3afc2"
  night-hairline: "#243049"
  night-hairline-strong: "#36445f"
  night-indigo-wash: "#1f1d4d"
  night-indigo-ink: "#c7d2fe"
  night-rail: "#0f1727"
  night-rail-raised: "#1a2438"
  night-danger: "#f87171"
  night-success: "#4ade80"
  night-warning: "#fbbf24"
  tone-0-brick: "#b91c1c"
  tone-1-teal: "#0f766e"
  tone-2-ochre: "#a16207"
  tone-3-violet: "#7e22ce"
  tone-4-green: "#15803d"
  tone-5-rose: "#be185d"
  tone-6-sky: "#0369a1"
  tone-7-ember: "#c2410c"
typography:
  display:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(28px, 2.6vw, 38px)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  message:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.3
  caption:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  meta:
    fontFamily: "Figtree, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1
    fontFeature: "\"tnum\" 1"
rounded:
  bubble-tail: "4px"
  s: "6px"
  m: "10px"
  l: "16px"
  bubble: "18px"
  composer: "22px"
  pill: "99px"
  round: "50%"
spacing:
  hair: "2px"
  xxs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "20px"
  xl: "24px"
  xxl: "32px"
  xxxl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.on-indigo}"
    typography: "{typography.label}"
    rounded: "{rounded.m}"
    padding: "0 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.indigo-deep}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.m}"
    padding: "0 16px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-raised}"
  button-block:
    width: "100%"
    height: "44px"
  icon-button:
    rounded: "{rounded.m}"
    size: "40px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.m}"
    padding: "0 14px"
    height: "44px"
  people-search:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.m}"
    padding: "0 14px"
    height: "44px"
  people-search-option:
    textColor: "{colors.ink}"
    rounded: "{rounded.s}"
    padding: "8px 10px"
  people-search-option-active:
    backgroundColor: "{colors.indigo-wash}"
  chat-search:
    backgroundColor: "{colors.slate-rail-raised}"
    textColor: "{colors.slate-rail-text}"
    rounded: "{rounded.m}"
    padding: "0 8px 0 12px"
    height: "40px"
  chat-search-result:
    textColor: "{colors.slate-rail-text}"
    rounded: "{rounded.m}"
    padding: "8px"
  chat-search-result-active:
    backgroundColor: "{colors.slate-rail-raised}"
  handle-input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.m}"
    padding: "0 14px"
    height: "44px"
  composer:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    typography: "{typography.message}"
    rounded: "{rounded.composer}"
    padding: "11px 14px"
    height: "44px"
  send-button:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.on-indigo}"
    rounded: "{rounded.round}"
    size: "44px"
  bubble-incoming:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.message}"
    rounded: "{rounded.bubble}"
    padding: "7px 12px 8px"
  bubble-own:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.on-indigo}"
    typography: "{typography.message}"
    rounded: "{rounded.bubble}"
    padding: "7px 12px 8px"
  room-row:
    textColor: "{colors.slate-rail-text}"
    rounded: "{rounded.m}"
    padding: "10px"
  room-row-hover:
    backgroundColor: "{colors.slate-rail-raised}"
  room-row-active:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.on-indigo}"
  unread-badge:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.on-indigo}"
    rounded: "{rounded.pill}"
    padding: "0 6px"
    height: "20px"
  unread-badge-on-active:
    backgroundColor: "{colors.on-indigo}"
    textColor: "{colors.indigo-ink}"
  new-room-button:
    backgroundColor: "{colors.slate-rail-raised}"
    textColor: "{colors.slate-rail-text}"
    rounded: "{rounded.m}"
    padding: "0 14px 0 10px"
    height: "36px"
  avatar:
    textColor: "{colors.on-indigo}"
    rounded: "{rounded.round}"
    size: "40px"
  avatar-sm:
    size: "32px"
  avatar-xs:
    size: "24px"
  avatar-lg:
    size: "64px"
  avatar-xl:
    size: "112px"
  presence-dot:
    backgroundColor: "{colors.online}"
    rounded: "{rounded.round}"
    size: "34%"
  chip:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "32px"
  day-divider:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.pill}"
    padding: "3px 12px"
  load-earlier-button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "32px"
  load-earlier-button-hover:
    backgroundColor: "{colors.surface-raised}"
  step-number:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.round}"
    size: "24px"
  tip-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.m}"
    padding: "12px 14px"
  toast:
    backgroundColor: "{colors.slate-rail}"
    textColor: "{colors.slate-rail-text}"
    rounded: "{rounded.m}"
    padding: "6px 6px 6px 14px"
  form-alert:
    backgroundColor: "{colors.danger-wash}"
    textColor: "{colors.danger}"
    rounded: "{rounded.m}"
    padding: "12px 14px"
  profile-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    padding: "32px 24px"
    width: "360px"
  identity-button:
    rounded: "{rounded.m}"
    padding: "6px 8px"
  identity-button-hover:
    backgroundColor: "{colors.surface-raised}"
---

# Design System: Huginn

## Overview

**Creative North Star: "The Well-Kept Messenger"**

Huginn is the category-standard messenger played straight: a deep slate room rail on the left, a pale conversation pane on the right, the composer docked at the bottom. The bar is the finish of Telegram Web, WhatsApp Web and Discord. Nothing about the layout is novel on purpose. The craft is in the details a reviewer notices without being told: bubbles whose corners tighten where a run of messages joins, a stable colour per person, a send that settles from pending to delivered, a green presence dot on whoever is online, "is typing" in the header, a connection state that tells the truth, and people who are recognisable at a glance by photo or tone, with a profile one click from wherever their name appears.

The system is calm and dense in the way messengers are dense. One sans family (Figtree, self-hosted) carries every role. Colour does work: indigo marks what is yours or what you can act on, and the eight member tones tell people apart. Everything else is slate neutrals and 1px hairlines. Depth is close to flat, with soft ambient shadows only on things that float over the stream.

The build rejects the stock admin-template look: Material cards, centred forms floating on grey, and "Name: x Id: y" rows. Light and dark schemes are both first-class and follow the OS unless the user picks one.

**Key Characteristics:**
- Three-pane messenger grammar: 300px slate rail, conversation pane, docked composer; phone collapses to list and room as separate screens.
- Indigo is the single accent, reserved for own bubbles, primary actions and selection.
- Eight stable hashed member tones for avatars and sender names.
- Grouped bubble corners (18px outer, 6px joint, 4px tail).
- One Figtree stack, 1px hairlines, inline 2px-stroke SVG icons on a 24px grid.
- Live state is visible: optimistic pending, delivered check, arrival motion, presence dots, typing, unread counts, connection state.
- Direct chats read as the other person (their name, photo or tone, presence); groups keep a room name and initials.
- Names show as display name first, @username second; every person in the conversation pane opens a profile drawer.

## Colors

Cool slate neutrals with one indigo accent and an eight-hue member palette; every role has a light and a night value.

### Primary
- **Signal Indigo** (`indigo`): own message bubbles, primary buttons, the send button, the active room row, the "New group" button when its screen is open, unread badges, links, focus outlines, text selection and the caret. Hover deepens to **Indigo Deep** (`indigo-deep`).
- **Indigo Wash** (`indigo-wash`, night `night-indigo-wash`): the 3px focus halo around fields, the tile behind empty-state icons and the highlighted option in people search, with **Indigo Ink** (`indigo-ink`, night `night-indigo-ink`) for the glyph or text sitting on it. Indigo Ink also carries live activity text on light surfaces: the header typing line, the search result action label ("Message", "Add") and the tip card icon.
- **On Indigo** (`on-indigo`) for text on the accent, and **On Indigo Muted** (`on-indigo-muted`) for timestamps, ticks and member lines inside indigo.

### Neutral
- **Conversation Tint** (`conversation-tint`, night `night-ground`): the conversation pane ground, overlaid with an 18px dot grid in **Conversation Dot**.
- **Surface** (`surface`, night `night-surface`): room header, composer bar, incoming bubbles, the auth form panel, create-group body, the profile editor pane and the profile drawer.
- **Surface Raised** (`surface-raised`, night `night-surface-raised`): the composer field at rest, chips, secondary button hover, disabled send, the hovered header identity, read-only field values, and the ground behind a loading avatar photo.
- **Ink** (`ink`) and **Ink Muted** (`ink-muted`): primary text and every secondary line (descriptions, placeholders, timestamps, hints).
- **Hairline** (`hairline`) and **Hairline Strong** (`hairline-strong`): 1px borders. Hairline separates panes and bars; Hairline Strong outlines fields and secondary buttons.
- **Slate Rail** (`slate-rail`, night `night-rail`): the sidebar, the auth showcase panel and toasts. **Slate Rail Raised** for hovered rows, nested panels, the rail search field and the highlighted search result, **Slate Rail Line** for rail hairlines and the search field border, **Slate Rail Text** and **Slate Rail Text Muted** for text on slate.

### Status
- **Danger** (`danger` on `danger-wash`), **Success** (`success`), **Warning** (`warning`), each with a brighter night value. Used for field errors, form alerts, password rules met, an available username (success, with a check), the destructive "Remove" photo action (danger text, danger-wash hover), the offline banner, and the composer counter at its limit (danger).
- **Online** (`online`): the presence dot only, one value in both schemes. It never colours text; presence in words ("Online", "is online") stays in muted ink.
- **Rail status tints**: on the always-dark rail footer the connection line is coloured by state with the 300-weight tints already used for night member names: green #86efac (online), amber #fcd34d (connecting), red #fca5a5 (offline).

### Member Tones
- Eight tones, ordered so consecutive ids land on distant hues: Brick, Teal, Ochre, Violet, Green, Rose, Sky, Ember (`tone-0-brick` through `tone-7-ember`). The tone fills the avatar behind white initials when a person has no photo. A paired text value colours the sender name on bubbles; in light mode it equals the fill (Ochre darkens to #92400e for contrast), and in night mode it lifts to the 300-weight tint of the same hue (for example #fca5a5 for Brick).

### Named Rules
**The One Accent Rule.** Indigo means "yours" or "act here": own bubbles, primary actions, selection, focus, unread counts, links. It is never used for decoration, headings or incoming message text; a link inside an incoming bubble is an action and is the one indigo mark there.

**The Stable Tone Rule.** A person or room keeps one tone everywhere, derived from its numeric id (id mod 8) or an FNV-1a hash of the name. Never pick a tone by hand or by position in a list.

**The Two Grounds Rule.** Slate is for the rail and things that float above the app (toasts, the auth showcase). The conversation and its controls sit on light surfaces. Do not put conversation content on slate.

## Typography

**Display Font:** Figtree (with system-ui, -apple-system, Segoe UI, sans-serif)
**Body Font:** Figtree (same stack)

**Character:** One friendly, slightly rounded geometric sans used at every size. Hierarchy comes from weight (400, 600, 700) and size, never from a second family.

### Hierarchy
- **Display** (700, clamp 28-38px, 1.15, -0.02em): the pitch headline on the auth showcase only.
- **Headline** (700, 28px, 1.2, -0.02em): auth form titles. The start-chat heading and the profile drawer's name step down to 22px at -0.01em, 1.25; the profile editor's preview name is 20px 700.
- **Title** (700, 16px, 1.3): room, create-group, profile editor and profile drawer header titles, empty-stream titles.
- **Body** (400, 15px, 1.5): base text everywhere. Chat names in the rail, people-search and chat-search names are body at 600. The @handle under a name in the profile drawer and editor is body in muted ink.
- **Message** (400, 15px, 1.4): bubble text, preserves line breaks and wraps anywhere.
- **Label** (600, 14px): field labels, button text at 14-15px, the New room button. Sender names on bubbles are 13px at 700 in the member tone.
- **Caption** (400, 13px, 1.4): room-row previews, the room header status line, search sub-lines (@username) and status, descriptions, field hints and errors, the tip card. The typing line is caption at 500 in Indigo Ink. Day dividers, history notes, section counts, room-row activity times and the composer hint and counter use 12px; unread badges are 12px at 700. Group labels in rail search results ("Contacts", "Groups", "New people") and fact labels in the profile drawer ("Bio", "Username", "Joined") are 12px 600 in muted ink, sentence case.
- **Meta** (400, 11px, 1, tabular numerals): timestamps inside bubbles.

### Named Rules
**The Weight Not Family Rule.** Build hierarchy with Figtree's 400 / 600 / 700 weights and the sizes above. No second typeface, no uppercase labels, no tracked-out small caps.

**The Name Then Handle Rule.** A person is shown by display name, falling back to their username, everywhere a name appears: rail rows, headers, sender names, chips, search results, typing lines. The username appears only as a secondary "@username" line in muted ink. Initials come from the display name when one is set.

**The Tabular Time Rule.** Every `time` element and every count (unread badges, the composer counter, pager, section count) uses tabular numerals so numbers do not jitter. Times are 24-hour (HH:mm) in bubbles and in room rows alike; earlier days read "Yesterday" or a short date in the rail, and a bubble time carries the full date ("Tuesday 20 October 2026, 14:05") as its title.

## Layout

Desktop is a two-column grid: a fixed 300px slate rail and a flexible detail pane filling 100dvh, each scrolling independently. Bars (rail head, room header, create-room header) are 64px tall with a 1px hairline beneath. The message stream and composer are centred to a 820px measure inside the pane, so long lines stay readable on wide screens; messages bottom-align when the history is short.

Incoming messages leave 15% free on the right and own messages 15% on the left (8% on phones), so the two sides never meet. A run of consecutive messages from one sender sits 2px apart, and a new sender opens with 8px. Day dividers are sticky pills 8px from the top of the stream.

Spacing works on a 4px base with frequent 2, 6, 10 and 14px half-steps inside controls (see `spacing` tokens). Pane padding is 20px desktop, 10-12px on phones. Forms stack fields 20-24px apart with 6px between label and control, inside a 400px (auth) or 560px (create room) measure.

With no room open, the detail pane shows the start-chat guide: a 480px column centred in the pane with 14px between its parts, padded 40px by 24px. A direct chat is the other person throughout: their display name is the title and their avatar (photo or initials) stands in for the room avatar, in the rail, in search results and in the room header, and the header drops the member stack. Incoming bubbles in a direct chat show no sender name or avatar; groups show both. A draft direct chat with no messages yet centres a 64px partner avatar over "Say hi to [name]".

The rail head is followed by a 40px "Search people and chats" field (12px inset). While it holds a query, the section title, room list and pager give way to inline results in the rail itself, grouped as Contacts, Groups, then New people; there is no dropdown. The field stays put while the results scroll. The account bar is pinned to the rail's bottom.

The profile drawer is a 360px panel anchored to the right edge of the detail pane, over a scrim that covers only that pane; the rail stays usable. The profile editor ("Your profile") replaces the detail pane like create-group does, with a 64px header and a 560px measure padded 32px by 40px.

Breakpoints: at 767px and below the rail and the room become separate screens with a back control in the room header, the account bar and New group button give way to the tab bar and New message button (see Phone Navigation), the member stack and composer hint hide, toasts move to the bottom, above the tab bar, the profile drawer goes full width without its left hairline, and the profile editor stacks its photo block centred with full-width 44px actions. While the rail search holds a query on a phone with no rooms, the results replace the start-chat guide. A phone with no rooms yet shows one screen instead: the rail head, the start-chat guide (top-aligned, padded 24px by 16px), then the tab bar. From 768px to 1023px the header avatar stack shows two avatars plus the "+n" overflow. The auth split (5fr slate showcase, 7fr form) collapses to a single form column at 900px. Safe-area insets pad the composer, the tab bar and the rail footer.

## Elevation & Depth

Close to flat. Structure comes from tonal grounds (slate rail, tinted conversation pane, white bars) and 1px hairlines. Two soft, cool shadows exist and both are ambient, not structural.

### Shadow Vocabulary
- **Rest lift** (`box-shadow: 0 1px 2px rgba(15,23,42,0.07), 0 1px 1px rgba(15,23,42,0.04)`; night `0 1px 2px rgba(0,0,0,0.4)`): bubbles and day-divider pills, just enough to lift them off the dot grid.
- **Float** (`box-shadow: 0 12px 32px -8px rgba(15,23,42,0.22), 0 2px 6px rgba(15,23,42,0.06)`; night stronger black): elements that hover over content: toasts, the jump-to-latest pill, the user search results dropdown, the profile drawer.
- **Scrim** (`rgba(15,23,42,0.18)`): the dim behind the profile drawer, fading in over 200ms. The photo upload overlay uses a stronger slate (`rgba(15,23,42,0.45)`) with a white spinner.

### Named Rules
**The Float Only Rule.** Only things that sit above the stream or the page get the Float shadow. Panes, bars, cards and forms stay flat and are separated by hairlines.

## Shapes

Softly rounded rectangles with a few precise exceptions. Controls, rows, alerts and toasts use 10px; small inner items (dropdown options, skeleton lines) use 6px; larger panels and empty-state boxes use 16px. Avatars (and the photos inside them, cropped to cover), presence dots, step numbers and the send button are circles; chips, day dividers, counts, unread badges, the "Load earlier messages" button and the jump pill are full pills. The composer field is a 22px capsule. The logo tile is a 32px square at 9px.

Bubbles have their own geometry: 18px corners, with the corner on the sender's side tightening to 6px where it joins the next or previous message in a run and to 4px at the run's final bubble, forming a tail. Own bubbles mirror this on the right.

Borders are always 1px. Dashed hairlines mark empty placeholders (the empty room list).

## Logo

The carved raven: Huginn, Odin's raven of thought, as a head cut in flat facets, facing right toward the conversation. The full brand book, the four SVGs and the tokens are in [`docs/brand/`](docs/brand/README.md).

- **Files:** `huginn-mark.svg` (default: white raven on the indigo tile; favicon, rail head, auth showcase), `huginn-mark-night.svg` (dark contexts outside the app; the app uses the default mark in both themes), `huginn-raven.svg` (no tile, on light surfaces), `huginn-raven-mono.svg` (one ink).
- **Tile:** the tile belongs to the mark (64 units at rx 18, the 32px tile at 9px). The app draws it with `app-logo`; never put an icon on a CSS square.
- **Lockup:** the tile, then "Huginn" in Figtree 700 at -0.02em, 16px apart (half the tile).
- **Minimum size** 16px; **clear space** a quarter of the tile on every side.
- **Never** recolour it outside indigo, white, ink or the night pair, put it in a speech bubble, add a gradient or shadow, or flip it to face left.

## Components

### Buttons
Quiet, solid and compact.
- **Shape:** gently rounded (10px), 40px tall, 44px when full-width.
- **Primary:** indigo fill, white 600-weight text, 16px side padding, optional 18px leading icon with 8px gap.
- **Secondary:** white surface with a strong hairline, ink text; hover fills with the raised surface.
- **Hover / Focus:** 120ms colour transition; focus is a 2px indigo outline offset 2px. Disabled drops to 50% opacity.
- **Danger:** danger fill with white text (night: the bright danger with near-black text); hover deepens (night: lightens). Only as a confirmation dialog's action for something that can't be undone.
- **Icon button:** 40px square, transparent, 20px icon; hover fills with 10% of the current text colour so it works on both slate and white.
- **Send button:** 44px indigo circle at the composer's right; presses down to 92% scale; disabled turns raised-surface grey.
- **Identity buttons:** a person's avatar or name in the conversation pane is a bare button that opens their profile drawer. The direct-chat header identity (avatar, name, status line) fills with Surface Raised at 10px radius on hover; member-stack avatars lift 1px; sender names underline at a 2px offset; sender avatars and the draft partner avatar are bare circles. The account bar is the same kind of button on slate, filling Slate Rail Raised on hover and while the editor is open.

### Menu (chat row)
- Floating surface panel: 6px padding, 1px hairline, 10px radius, Float shadow, at least 232px wide, kept inside the window. Rows are 40px with an 18px muted icon and 14px text; hover and keyboard focus fill with the raised surface, and focus adds an inset 2px indigo ring.
- The mute submenu opens inline, indented under a hairline, with 36px rows.
- A pinned chat in the full main list also gets *Move up* / *Move down* (arrow icons) under Pin: the keyboard's way to reorder pins.
- Destructive items (Clear chat…, Delete chat…) sit below a 1px divider in danger ink, icon included, and fill with danger-wash on hover. A trailing "…" means a confirmation follows.

### Selection Bar
- Docked under the list on the slate rail, above the account bar, with a hairline above: equal-width icon-over-label buttons (18px icon, 11px 600 label) for Archive, Mute (an inline menu of durations, or Unmute), Read / Unread, Pin / Unpin, Delete (rose ink) and, for one chat, More, which holds only what the bar lacks: Clear chat, and Move up or down for a pinned chat. Touch screens show no row chevron. Disabled actions drop to 40% and say why in a tooltip and to screen readers.
- The list title becomes "✕ N selected" with a light-indigo "Select all"; rows lead with an 18px checkbox (4px radius, indigo fill and check when on) and picked rows take a 22% indigo wash. The row chevron hides.

### Selecting Messages
- Entered by the header's Select button, Ctrl/⌘+click on a message, or a long-press. Each message row leads with the same 18px checkbox at the far left (own messages included) and the whole row toggles; picked rows take a 12% indigo wash.
- The header becomes "✕ N selected"; the composer gives way to a bar with secondary Copy and Delete (danger ink) buttons, centred.
- Delete opens the confirmation dialog with a radio choice, Delete for me / Delete for everyone, when everyone is allowed (all yours and under 15 minutes, or you run the group; everyone is preselected). Otherwise it deletes for you and says so.
- Tombstones read "You deleted this message", "Deleted by an admin" or "This message was deleted", in italics without a tick; the list preview uses the same words.

### Search in Chat
- **Bar:** replaces the room header: a 44px input shape with an 18px search icon and a tabular "3 of 17", then 40px icon buttons for older, newer, the results list and close. At either end the arrow dims to 40% but keeps focus. A 13px muted line below says what was searched, with "Search older messages" as a 600 link. On phones the count moves to that line.
- **Highlights:** matched words take an 18% indigo wash on incoming bubbles and a 28% black one on your own. The current match is solid: indigo with white text on incoming bubbles, white with indigo text on your own.
- **Results:** a 320px column beside the messages from 1200px, over them below that. Rows are 8px padded at 10px radius: an sm avatar, the 600 name, a 12px date and a two-line 13px snippet with the match in bold. The current row fills Indigo Wash.
- Esc closes the list where it covers the messages, then the search, and focus returns to the header's Search button.

### Message Info
- A right drawer like the profile drawer (360px, Float shadow over the Scrim): your message as an own bubble with its full date, then "Read by N of M" (avatar, name, time), "Delivered to" and "Waiting". Readers who don't share receipts are counted in a muted line, never named. A direct chat shows just Delivered and Read with their times. Esc or the scrim closes it and focus returns.

### Message Actions
- **Hover pill (pointer devices):** beside the bubble, 28px surface circles with the Rest lift: React, Reply and ⋯. ⋯ opens a floating menu (180px, Float shadow, 36px rows with 16px icons): Reply, Copy text, Edit (yours, within 15 minutes), Save or Unsave, Select, then Delete… in danger ink under a divider. On touch screens the pill is hidden; a long-press selects, and the bar offers Reply and Edit for one message. Below 768px the bar's actions share its width without borders, a 12px word under each icon, 52px tall.
- **Quote:** inside the bubble above the text, a 3px bar in the quoted person's tone (on own bubbles, on-accent-2) over an 8% current-colour wash: their name (12px 700) and one line of their words (13px). Tapping it scrolls to the original, loading older pages if needed, and rings that bubble in 35% indigo that fades over 600ms.
- **Composer strip:** "Replying to Maya · …" or "Editing message · Esc to cancel", on the raised surface with a 3px indigo bar and a dismiss button. While editing, the send button shows a check. "edited" sits in italics before the time.

### Reactions
- **Quick bar:** a pill (surface, hairline, Float shadow) 4px above the row, on the bubble's side: six 36px emoji and a plus. Yours has an indigo ring on Indigo Wash, and choosing it again takes it away. It opens from the smile button that leads the hover pill. On touch screens it sits above the selection bar while one message is selected, with 44px targets.
- **Chips:** 26px pills under the bubble (32px on touch), an emoji and, from two up, a count. Yours has an indigo border on Indigo Wash. A chip opens the list of who reacted (you first, with Remove), in a 360px modal.
- **Picker:** a 360px modal, or a bottom sheet on phones, with a search field over named groups in 40px cells. The search has focus, except on touch screens, where the keyboard would cover the emoji.
- **Android:** the quick bar leads the long-press sheet, in 48dp targets. The picker and the list of who reacted are bottom sheets, and chips are 32dp.

### Saved Messages
- **Star:** a solid 11px star before the time, only for the person who saved it.
- **List:** in the rail, in the chat list's place, with the folder back arrow. Rows have the sender's avatar and name ("You · To Maya", "In Launch crew" as a 12px second line), the time, up to three lines of the message, and a solid amber (#fcd34d) star button that unsaves, with Undo in the toast. Choosing a row opens the chat at that message, ringed like a quote.
- **Overflow menu:** ⋯ beside "Chats": Select chats, Saved messages, Archived; the message menu's look, 200px, 40px rows (44px on touch).

### System Lines
- "You created the group “Launch crew”": centred, 12.5px muted text on a pill of 70% surface, never a bubble, no avatar or tick. They break bubble runs, never count as unread and can't be selected, replied to or deleted.

### Formatting
- `*bold*` (700), `_italic_`, `~strike~` and `` `code` `` (monospace at 0.9em on a 12% current-colour wash, 4px radius) render in bubbles; the list preview shows the text without markers.

### Drafts
- Unsent text stays per chat on the device. A chat you're not looking at previews it as "**Draft:** …" in light indigo (#a5b4fc; on-accent-2 on the open row) instead of the last message.

### Unread Divider
- "3 unread messages": a full-width 1px indigo hairline at 35% with a centred pill (accent-soft fill, Indigo Ink 12px 700 text). Opening a chat with unread messages scrolls so it sits a third of the way down when there's room. It stays until you leave the chat.

### Ticks
- 14px icons at the end of your bubble's meta: clock (sending), amber alert (not confirmed yet), check (sent), check-check (delivered), check-check in sky #7dd3fc (read, chosen to read on indigo), rose alert (not sent). Notes to self and tombstones have none.
- A refused send stays in place with a 12px danger line under it, "Not sent. Tap to see why.", which opens the reason with underlined Retry and Delete.
- The list shows the same tick before "You: …" on your own last message (sky when read).

### Switch
- `button.switch[role=switch]`: a 36×20 pill, Line Strong off and indigo on, with a 16px white knob that slides 160ms on the ease-out curve. Used across Settings.

### Notification Banner
- At the top of the rail, on the raised rail fill: one line with a bell, then "Turn on" (indigo) and "Not now" (outlined). After a refusal it becomes a short how-to-allow note with "Close".

### Group Info
- A modal dialog, 440px at most, with a sticky title and close button. Sections are separated by a line: photo and summary, name and description, members (with role as a muted label and text actions), owner settings as labelled selects, then Leave and Delete (danger).
- Past ten members, a search input sits above the list, with a muted "3 of 24 members" line (or "No members match …") under it.
- Adding members uses the People Search under a "People to add" label. People already in the group stay in the results, disabled.
- Outcomes are said inside the dialog, since a modal hides toasts from screen readers: a success is a visually hidden status line, a failure a danger-wash block under the title. Focus returns to the control that was used, or to the Members title when that control has gone.
- **Invite links (admins):** hairline-separated rows, the link in full (one click selects it), a muted line ("Works until 5 Jan, 22:57 · Admins approve · 3 joined"), then Copy link (secondary, "Copied" with a check afterwards) and Revoke… (quiet, danger ink). People asking to join come first, with Decline (quiet) and Let in (secondary).
- **Join bar:** under the room header, a 44px indigo-wash row with the users icon, "2 people want to join" and a bold "Review".
- A settings row may end in a select instead of a switch.
- A group with a photo shows it wherever its initials avatar would be.

### Join Page
- An invite link's page uses the sign-in layout: "You're invited to a group", the lg group photo beside a 20px name and muted member count, one muted sentence, then the primary Join group or Ask to join and a quiet "Not now". A dead link shows a danger-wash alert and "Go to your chats".

### Closed Composer
- When you can't write (left, removed, admins only), one centred muted line replaces the composer.

### Pin Reordering
- In the full main list (no filter), pinned rows drag with a mouse or pen (Angular CDK, vertical only, `grab` cursor). The lifted row takes Slate Rail Raised, the Float shadow and no chevron; its slot stays at 35% opacity, and the other rows slide 200ms on the ease-out curve. On touch screens, long-press and use More instead.

### Swipe Actions (phones)
- A touch row follows the finger sideways after 10px (vertical moves stay scrolls) and snaps back over 200ms on the ease-out curve. While it moves, the row takes the rail colour so it covers what it uncovers.
- **Left** uncovers an indigo Archive (or Unarchive) panel on the right; letting go past 96px archives, with Undo.
- **Right** uncovers two 72px Slate Rail Raised buttons, Pin and Mute (or Unpin and Unmute), each an 18px icon over a 12px 600 label; past half their width the row stays open on them until a tap. Mute from a swipe means Always, with Undo (an Unmute of a timed mute has none, as it can't be put back exactly).
- Every swipe has a menu equivalent.

### Confirmation Dialog
- A native modal dialog: at most 400px wide, 24px padding, 16px radius, hairline, Float shadow, over the Scrim. It rises 6px and fades in over 200ms.
- An 18px 650-weight title that names the result ("Delete chat with Sam Rivera?"), one muted sentence of consequence, then Cancel (secondary) and the action (danger) right-aligned, 8px apart. Below 480px wide the buttons stack, action on top, at 44px.
- Cancel has focus first, Esc and a click on the scrim cancel, and focus goes back to where it was (or to the list, when the row is gone).
- **With proof (Delete my account):** a labelled field sits between the sentence and the actions and has focus first instead. Enter submits it, a refusal shows as the field's error line, and while the action runs its label reads "Deleting…" and nothing can be pressed.

### Chips
- **Style:** 32px pill, raised surface, 1px hairline, 14px 500 text, with an xs avatar leading.
- **State:** removable chips carry a 26px circular remove button that fills with hairline on hover. Your own chip comes first with a muted "(you)" and no remove button.
- **Entry:** a new chip scales in from 94% over 200ms on the ease-out curve.
- **Filter chips (rail):** All · Unread · Groups under the list title: 28px pills with a slate-line border, 13px 500 muted text, hover filling Slate Rail Raised. The chosen one is indigo with white text (on the slate rail the accent-soft fill would glare). They're toggle buttons (`aria-pressed`) in a labelled group.

### Inputs / Fields
- **Style:** 44px tall, 10px radius, white surface, strong hairline, 14px side padding, placeholder in muted ink.
- **Focus:** border turns indigo and a 3px indigo-wash halo appears outside it.
- **Error:** border turns danger, the halo turns danger-wash, and a 13px error line with a 15px icon sits below.
- **Live username check:** the username field (register and profile editor) narrates its state in the line below: muted hint, a 12px spinner while checking, a danger line with the alert icon when taken or invalid, and a 13px success line with a 15px check when available.
- **Handle input:** the username field in the profile editor carries a muted "@" prefix inside the input shape; focus and error move to the wrapper.
- **Counter and read-only:** the bio textarea (88px minimum, vertical resize) shows a tabular "n / 160" at the right of its hint line. Read-only values (email) sit in a 10px-radius Surface Raised block in muted ink, with no border.
- **Composer:** a 22px capsule on the raised surface that grows from 44px to 160px, turning white on focus with the same indigo halo. Below it a 12px hint row; past 1800 characters a tabular "n / 2000" counter appears at its right and turns danger at 600 when the 2000 limit is reached.

### People Search (combobox)
- **Field:** the input shape (44px, 10px radius, strong hairline) with an 18px search icon leading at 10px gap and a spinner trailing while searching; focus moves to the wrapper (indigo border, indigo-wash halo).
- **Results:** a 4px-padded list on the surface with a hairline border, 10px radius and the Float shadow, dropping in 4px over 200ms, capped at 296px. Options are 8px 10px rows at 6px radius: an sm avatar with presence, the 600 display name, and a 13px muted sub-line reading "@username", with " · online" appended when they are online. The highlighted option (arrow keys or pointer) fills Indigo Wash and reveals a 13px 600 Indigo Ink action label with a 16px icon ("Message" in start chat, "Add" in room creation).
- **Disabled options:** a person who can't be picked keeps their row, with the avatar at 55%, the name in muted ink, the reason after the username ("@sam · Already in this group"), and no action label. Highlighted, it fills Surface Raised instead of Indigo Wash.
- **Status:** a 13px muted live line under the field narrates idle hint, searching, count found, no match and error in full sentences.

### Chat Search (rail)
- **Field:** 40px on Slate Rail Raised with a Slate Rail Line border at 10px radius, a 17px search icon, 14px text in Slate Rail Text and a muted placeholder; a 14px spinner while searching and a 26px circular clear button once there is a query.
- **Results:** inline in the rail, 4px 8px padded, under 12px 600 muted group labels "Contacts", "Groups" and "New people"; a group with no results is left out. Rows are 8px padded at 10px radius with 12px gap: a 40px avatar, the 600 name, and a 13px muted sub-line ("@username", "@username · online", or a group's members, "Maya, Sam, +3", whoever matched first; "n members" when the chat isn't on this device yet). Notes to self sits first under Contacts when the query names it. The highlighted row (arrow keys or pointer) fills Slate Rail Raised and its ring follows; New people rows reveal an 18px message icon. Each group shows 5 rows, then a 40px "Show all" row (14px 600, 16px chevron) that the arrow keys reach like any other; the highlight then moves to the first new row. Past 50, a muted line asks for a longer query. Empty, failed and searching states are 14px muted sentences. While the server answers, and when it can't be reached, the chats on this device fill Contacts and Groups; a failure says so above them with a 36px "Try again" button, and the search runs again by itself on reconnecting. A visually hidden status line reads out the count in each group.

### Navigation (room rail)
- **Style:** slate rail with the brand and New group button in a 64px head, the chat search, a muted 13px "Chats" section title with a pill count, the room list, a pager, and a darker footer holding the signed-in user (a button that opens the profile editor) and connection state.
- **Rows:** avatar, then two lines: the 600-weight name with a 12px muted activity time at its right, and a 13px muted preview ("You: …" or "name: …", or "No messages yet · members") with the unread badge at its right. 10px padding, 10px radius, 2px gaps. Hover fills with Slate Rail Raised; the active room fills indigo and its time and preview turn On Indigo Muted. A newly created room slides in and flashes indigo-tinted over 2.4s.
- **Unread:** a 20px indigo pill badge (capped at "99+") and emphasis by brightness, not weight: the name goes white and the preview lifts to Slate Rail Text. On the active row the badge inverts to white with Indigo Ink text at its light value (#3730a3) in both schemes; the night build currently inherits the pale night Indigo Ink there, which is a defect, not the rule.
- **Direct rooms:** a two-person room shows the partner's display name and avatar (photo or initials) with presence instead of the room name and initials.
- **Mobile:** the rail is the whole screen; opening a room replaces it and shows a back control.

### Message Requests and Blocking
- **Folder row:** like Archived, above it: the inbox icon, "Message requests", "n waiting", and the 10px indigo dot while something is new. It shows only when a request waits.
- **Request card (rail):** Slate Rail Raised, 10px radius and padding: the 40px avatar with name, @handle and "Not in your contacts", then a hairline "Show message" button, then Accept (primary), Delete and Block (outlined on slate, Block in light rose #fca5a5), 36px tall and 44px on touch. The open request's card takes an indigo border.
- **Request in the room:** a centred 360px surface card (lg avatar, 18px name, handle, one line on what the sender can't see) opens the stream, and Accept, Delete and Block replace the composer. Messages have no actions until it's accepted.
- **Request not accepted yet (the sender's room):** a 13px secondary-ink line above the composer, "Sam hasn't accepted your message request yet." The composer still works, and the line goes when they accept.
- **Blocked chat:** the status line reads "Blocked", no presence shows, and the composer gives way to "You blocked Sam Rivera." with a secondary Unblock.
- **Block @sam… / Unblock @sam** sits in the row menu after Clear chat and under the facts in the profile drawer, with the ban icon; Block is danger ink and asks first, Unblock is plain and doesn't.
- **Blocked people:** the last part of Settings, Privacy: hairline rows with avatar, name, @handle and Unblock, or "You haven't blocked anyone."

### Phone Navigation (767px and below)
- **Tab bar:** a floating 99px-radius surface pill inset 12px, with Chats (unread badge), People and You (your avatar): 18px-plus icon over an 11px 600 label, the current one on Accent Soft. It hides in a chat, on New message and on New group. The strip behind it takes the colour of the screen above.
- **New message button:** a 56px Signal Indigo square with a large radius, bottom right of the chat list; hidden while searching or selecting.
- **New message:** a full screen with New group, Notes to self, then People.
- **People:** a New group row, the username search, then everyone you share a chat with, by name: "Online now" and "Everyone", or "Your contacts" when nobody is online.
- **You:** Settings, as a list of sections; Sign out is under Account. Connection trouble shows in the rail head.
- **System back:** closes one screen at a time (name step, New group, New message, You, a profile panel, the chat, search, the row menu, selection, the Message requests or Archived folder, then People) before it leaves the app.
- **New group (all widths):** two steps, "Add people" (search, or tick contacts; the head counts them) then name the group. Backing out with people picked asks "Discard group?".

### Message Bubble (signature)
- Incoming bubbles are white with ink text. In groups, the first message of a run carries a 13px sender name in the member tone and the last carries a 32px sender avatar to the bubble's left (earlier ones hold its space); both open the sender's profile. Direct chats show neither. Own bubbles are indigo with white text.
- An 11px timestamp floats onto the last line when there is room, followed by a 14px state icon: a clock while pending (bubble at 85% opacity) and a check once the server echo matches.
- A send the server has not confirmed in time shows an alert icon in pale amber (#fde68a) instead of the clock. The time's title carries the full date.
- Links in message text are underlined at 500 weight with a 2px offset and wrap anywhere: the Link colour (`--link`: indigo by day, `#a5b4fc` at night) in incoming bubbles and everywhere else, On Indigo in own bubbles. The night value keeps links above 4.5:1 on night surfaces.
- Arrivals rise 10px and scale from 98% over 280ms on the ease-out curve; reduced motion makes it instant.

### History Edge
- At the top of a truncated history sits a 32px pill button, "Load earlier messages" (surface, strong hairline, 13px 600, raised on hover, spinner while loading), beside a 12px muted "n of m shown". Once the full history is loaded the edge is a 12px muted note: "This is the start of [room]."

### Room Header
- 64px surface bar: avatar (the partner's, with presence, in a direct chat, where avatar, name and status form one identity button), a 16px 700 title, and one 13px muted status line that joins the description with presence ("@maya · online", "@maya · last seen today at 14:02", "2 of 4 others online", "5 members"). When someone's presence isn't shared, only the @username shows, never "offline".
- **Typing:** while someone types, the status line is replaced by three 5px dots bobbing 2px in a 1.2s stagger and "maya is typing…" (or "a and b are typing…", "3 people are typing…"), 500 weight in Indigo Ink.
- **Members:** up to three sm avatars with presence, 6px apart, each a button to that member's profile, then a raised "+n".

### Connection Status
- In the rail footer the signed-in user's sm avatar carries the presence dot while connected, and a 12px line under the username reads "Online", "Connecting…" or "Offline, retrying" in the rail status tints. When not connected, an amber-tinted banner sits above the composer.

### Avatars
- Circles at 112 (xl: 38px initials), 64 (lg: 22px), 40, 32 and 24px. A person with a photo shows it cropped to cover the circle, on Surface Raised while it loads; if it fails or is absent, white 700-weight initials (two letters, letters only, from the display name) sit on the member tone. Rooms always use initials. The xl size is for the profile drawer and editor; lg for the draft chat greeting. Room header stacks show overflow as a raised-surface "+n" avatar.
- **Presence:** an online person's avatar carries an Online dot at its bottom right, 34% of the avatar (at least 9px), with a 2px ring.

**The Ring Matches Ground Rule.** The presence dot's ring is the colour of whatever the avatar sits on, set through `--ring` by the host: slate rail, raised slate on hover, indigo on the active row, the darker footer, the white header. Any new surface that shows presence sets its ring, including its hover and active states.

### Notes to self
- Its avatar is the bookmark icon (45% of the circle) on the default indigo avatar, in the rail, search and header. The header's status line reads "Only you can see this"; there are no member stack, presence, typing or ticks (a note still waiting to send keeps its clock).
- The draft and empty state use the bookmark in the indigo-wash tile: "Notes to self. Only you can see this." Search offers it by name before the first note, and the start guide links to it.

### Profile Drawer
- A 360px Surface panel from the right of the detail pane with a 1px hairline left edge, the Float shadow and the scrim, sliding 24px in over 280ms on the ease-out curve. A 64px header with the 16px 700 "Profile" title and a close icon button.
- The body centres an xl avatar with presence, the 22px name, the muted @handle and a 13px presence line, then a primary "Message" button (160px minimum) when you are not already in a chat with them. Below a hairline, a stacked facts list: 12px 600 muted labels over values, each fact divided by a hairline, 14px vertical padding. A 13px muted note closes it ("Emails are never shown to other people."), with a spinner line while the full profile loads.

### Settings
- Replaces the detail pane, opened from the account bar (the whole button, with a sliders icon) or the phone's You tab. A 64px header with a back button, then a 208px list of sections (40px rows, 18px icon, 600 label; the open one on Accent Soft in Indigo Ink) behind a hairline, and the section at a 560px measure under a 20px 700 title: Profile, Privacy, Notifications, Chats, Appearance, Devices, Account.
- On a phone the list is the first screen (52px rows with a chevron) and each section is its own, titled in the header. The tab bar stays; You returns to the list. Focus follows the screen.
- **Rows:** hairline, 10px radius, 12px 14px padding: an 18-20px muted icon, a 600 name over a 14px muted explanation, and the control at the end (switch, select or button).
- **Choice:** the same row with the name and explanation above native radio buttons (18px, indigo) in a line that wraps; 44px targets on a phone.
- **Quiet hours:** a switch row; while it is on, a second row holds From and To time fields (44px, the browser's own picker), one above the other on a phone. When the times belong to another time zone, a muted line names it beside a secondary "Use this device's zone" button.
- **Text size:** Small, Default or Large sets the message text, the composer and the message details to 13, 15 or 18px, and sender names and quotes to 12, 13 or 15px (`--msg-text`, `--msg-text-2`). Times, ticks and the rest of the app keep their size; browser zoom enlarges everything.
- **Saved:** changes save at once. A 13px success "Saved" with a check shows beside the control for 2 seconds. A refused change puts the control back and a toast says why. Offline, a raised strip says settings can be changed when the connection is back; before the settings have loaded, the section says so instead of showing defaults.
- **Keyboard shortcuts:** a hairline list with 13px 600 keys in Surface Raised boxes at 6px radius, hidden on phones.

### Profile Editor
- The Profile section of Settings. A photo block (xl avatar, 24px gap, hairline below) holds the 20px preview name, @handle, a secondary "Add photo" / "Change photo" button with a plus icon, and a quiet danger "Remove" button; while uploading, a slate overlay with a white 24px spinner covers the avatar and the buttons drop to 50% opacity.
- The form stacks display name (marked "optional" in muted 400), the handle input with its live check, bio with counter, and read-only email, 22px apart, then primary "Save changes" (spinner and "Saving…" while busy, disabled until dirty) and secondary "Cancel".

### Toasts
- Slate panel, 10px radius, Float shadow, 18px leading icon (green for success, rose for error), 32px dismiss button. Top right under the header on desktop, bottom full-width on phones.
- **Undo:** a reversible action ("Chat archived.") gets a 700-weight "Undo" text button in light indigo (#a5b4fc, readable on slate) before the dismiss button, and a 2px light-indigo countdown along the bottom edge that empties over 5 seconds. The clock stops while the pointer or focus is on the toast. Under reduced motion the countdown bar is hidden; the time is the same.

### Empty and Loading States
- Empty states centre a 48-56px indigo-wash icon tile, a title, a muted line and, where useful, a primary button. Loading uses pulsing skeletons at 10% of the current colour, shaped like the content they replace (bubble-shaped in the stream, row-shaped in the rail).
- **Start chat (empty detail pane):** a left-aligned guide rather than a centred card: a 52px icon tile at 16px radius, the 22px heading ("Start your first chat" or "Pick a room, or start a new chat"), a muted lede held to 46ch, the people search, then three numbered steps below a hairline (24px circles with a strong hairline and 12px 700 numerals, 14px muted text with the key phrase in 600 ink), and a tip card (surface, hairline, 10px radius, 13px muted text with a 16px Indigo Ink icon). The rail's empty state ("No chats yet") has no button; it points to the search above.

## Do's and Don'ts

### Do:
- **Do** keep the three-pane messenger grammar: 300px slate rail, conversation pane with 64px header, composer docked at the bottom.
- **Do** reserve indigo for own bubbles, primary actions, selection and focus.
- **Do** colour every person through the tone pipe so their avatar and sender name match everywhere.
- **Do** use the grouped bubble corners (18px, 6px joint, 4px tail) for any message-like element, including previews.
- **Do** use inline SVG icons on the 24px grid with a 2px round stroke, sized 14-20px.
- **Do** show live state truthfully: pending clock, delivered check, presence dots, typing line, unread badges, connection status, offline banner.
- **Do** design every screen at phone width first-class, with safe-area insets on docked bars.
- **Do** set `--ring` on any surface that hosts an avatar with presence, for every state of that surface.
- **Do** keep times 24-hour (HH:mm) and tabular wherever they appear.
- **Do** show people through the display-name pipe, with "@username" as the secondary line.
- **Do** make another person's avatar or name in the conversation pane open their profile drawer.
- **Do** honour prefers-reduced-motion by collapsing animation and transition to instant.

### Don't:
- **Don't** use Material cards, centred forms floating on grey, or "Name: x Id: y" label rows. Profile facts stack a small muted label over the value, divided by hairlines.
- **Don't** introduce a second typeface or a second accent colour.
- **Don't** put a shadow on panes, bars or forms; only floating elements get the Float shadow.
- **Don't** hand-pick member colours or reuse indigo as a member tone.
- **Don't** use emoji or text glyphs as icons.
