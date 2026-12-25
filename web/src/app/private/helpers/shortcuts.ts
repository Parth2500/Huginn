/** Desktop keyboard shortcuts (ux-design.md §1.3). The settings page lists these. */
export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

const MOD = IS_MAC ? '⌘' : 'Ctrl';
const ALT = IS_MAC ? '⌥' : 'Alt';

export const SHORTCUTS: { keys: string[]; action: string; note?: string }[] = [
  { keys: [MOD, 'K'], action: 'Search people and chats' },
  {
    keys: [MOD, 'N'],
    action: 'New message',
    note: 'Only in the installed app. In a browser tab, this opens a new window.',
  },
  { keys: [ALT, '↑'], action: 'Previous chat' },
  { keys: [ALT, '↓'], action: 'Next chat' },
  { keys: [MOD, 'F'], action: 'Search in this chat' },
  { keys: [MOD, 'Shift', 'M'], action: 'Mute or unmute this chat' },
  { keys: ['↑'], action: 'Edit your last message', note: 'When the message box is empty.' },
  { keys: ['Esc'], action: 'Close a panel, or cancel a reply, an edit or a selection' },
];

export type Shortcut = 'search' | 'new' | 'previous' | 'next' | 'mute';

/** Which app-wide shortcut a key press is, if any. The chat pane handles its own. */
export function shortcutOf(event: KeyboardEvent, mac = IS_MAC): Shortcut | null {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && !event.altKey) {
    if (event.shiftKey) {
      return key === 'm' ? 'mute' : null;
    }
    return key === 'k' ? 'search' : key === 'n' ? 'new' : null;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    return key === 'arrowup' ? 'previous' : key === 'arrowdown' ? 'next' : null;
  }
  return null;
}
