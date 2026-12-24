import { shortcutOf } from './shortcuts';

const press = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key, ...init });

describe('shortcutOf', () => {
  it('uses Ctrl, or ⌘ on a Mac, so text editing keys keep working there', () => {
    expect(shortcutOf(press('k', { ctrlKey: true }), false)).toBe('search');
    expect(shortcutOf(press('k', { metaKey: true }), true)).toBe('search');
    expect(shortcutOf(press('k', { ctrlKey: true }), true)).toBeNull();
  });

  it('knows the rest, and leaves near misses alone', () => {
    expect(shortcutOf(press('M', { ctrlKey: true, shiftKey: true }), false)).toBe('mute');
    expect(shortcutOf(press('m', { ctrlKey: true }), false)).toBeNull();
    expect(shortcutOf(press('ArrowUp', { altKey: true }), false)).toBe('previous');
    expect(shortcutOf(press('ArrowDown', { altKey: true }), false)).toBe('next');
    expect(shortcutOf(press('ArrowDown', { altKey: true, shiftKey: true }), false)).toBeNull();
    // AltGr arrives as Ctrl+Alt: it types letters, so it's never a shortcut.
    expect(shortcutOf(press('n', { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(shortcutOf(press('k'), false)).toBeNull();
  });
});
