import { bannerAllowed, dismiss, dndEnd, keyBytes, notifyAction } from './notify-rules';

describe('notify rules', () => {
  it('stays quiet for the chat on screen, chimes while visible, notifies when hidden', () => {
    expect(notifyAction(true, true)).toBe('nothing');
    expect(notifyAction(false, true)).toBe('sound');
    expect(notifyAction(false, false)).toBe('system');
  });

  it('snoozes the banner for 7 days, and for good after two dismissals', () => {
    const day = 24 * 60 * 60 * 1000;
    const once = dismiss({ dismissals: 0, until: 0 }, 0);
    expect(bannerAllowed(once, 6 * day)).toBe(false);
    expect(bannerAllowed(once, 7 * day)).toBe(true);
    expect(bannerAllowed(dismiss(once, 7 * day), 100 * day)).toBe(false);
  });

  it('decodes a base64url key', () => {
    expect([...keyBytes('-_8')]).toEqual([251, 255]);
  });

  it('ends do not disturb', () => {
    const now = new Date(2026, 0, 31, 22, 0);
    expect(new Date(dndEnd('1h', now))).toEqual(new Date(2026, 0, 31, 23, 0));
    expect(new Date(dndEnd('tomorrow', now))).toEqual(new Date(2026, 1, 1, 8, 0));
  });
});
