import {
  bannerAllowed,
  dismiss,
  dndEnd,
  inQuietHours,
  keyBytes,
  mayDisturb,
  notifyAction,
  sameClock,
  zoneName,
} from './notify-rules';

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

  const quiet = { quietHours: true, quietStart: '22:00', quietEnd: '07:00', quietZone: 'Asia/Kolkata', dndUntil: null };

  it('keeps quiet hours over midnight, on the clock they were set in', () => {
    const at = (time: string) => inQuietHours(quiet, new Date(`2026-12-15T${time}Z`));
    expect(at('16:29:00')).toBe(false); // 21:59 there
    expect(at('16:30:00')).toBe(true);
    expect(at('01:29:00')).toBe(true);
    expect(at('01:30:00')).toBe(false);
    const nap = { ...quiet, quietStart: '13:00', quietEnd: '14:00', quietZone: 'UTC' };
    expect(inQuietHours(nap, new Date('2026-12-15T13:30:00Z'))).toBe(true);
    expect(inQuietHours(nap, new Date('2026-12-15T14:00:00Z'))).toBe(false);
  });

  it('may disturb outside quiet hours and do not disturb only', () => {
    const night = new Date('2026-12-15T20:00:00Z');
    expect(mayDisturb(quiet, night)).toBe(false);
    expect(mayDisturb({ ...quiet, quietHours: false }, night)).toBe(true);
    expect(mayDisturb({ ...quiet, quietHours: false, dndUntil: '2026-12-15T20:01:00Z' }, night)).toBe(false);
    expect(mayDisturb({ ...quiet, quietZone: 'Mars/Olympus' }, night)).toBe(true);
  });

  it('compares time zones by their clocks, not their names', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(sameClock('Asia/Calcutta', 'Asia/Kolkata', now)).toBe(true);
    expect(sameClock('Europe/London', 'Africa/Abidjan', now)).toBe(false); // the same only in winter
    expect(zoneName('Asia/Kolkata', now)).toBe('India Standard Time');
    expect(zoneName('Mars/Olympus', now)).toBe('Mars/Olympus');
  });
});
