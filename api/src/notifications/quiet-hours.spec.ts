import {
  inQuietHours,
  isClockTime,
  isTimeZone,
  QuietHours,
} from './quiet-hours';

const quiet = (change: Partial<QuietHours> = {}): QuietHours => ({
  quietHours: true,
  quietStart: '22:00',
  quietEnd: '07:00',
  quietZone: 'UTC',
  ...change,
});
const at = (iso: string) => new Date(iso);

describe('quiet hours', () => {
  it('run over midnight, from the start up to the end', () => {
    expect(inQuietHours(quiet(), at('2026-12-15T21:59:59Z'))).toBe(false);
    expect(inQuietHours(quiet(), at('2026-12-15T22:00:00Z'))).toBe(true);
    expect(inQuietHours(quiet(), at('2026-12-16T00:00:00Z'))).toBe(true);
    expect(inQuietHours(quiet(), at('2026-12-16T06:59:59Z'))).toBe(true);
    expect(inQuietHours(quiet(), at('2026-12-16T07:00:00Z'))).toBe(false);
  });

  it('can be within one day', () => {
    const nap = quiet({ quietStart: '13:00', quietEnd: '14:30' });
    expect(inQuietHours(nap, at('2026-12-15T12:59:00Z'))).toBe(false);
    expect(inQuietHours(nap, at('2026-12-15T13:00:00Z'))).toBe(true);
    expect(inQuietHours(nap, at('2026-12-15T14:30:00Z'))).toBe(false);
    expect(inQuietHours(nap, at('2026-12-15T23:00:00Z'))).toBe(false);
  });

  it('follow the clock of their zone, also when it changes for summer', () => {
    const india = quiet({ quietZone: 'Asia/Kolkata' });
    expect(inQuietHours(india, at('2026-12-15T16:29:00Z'))).toBe(false);
    expect(inQuietHours(india, at('2026-12-15T16:30:00Z'))).toBe(true);
    expect(inQuietHours(india, at('2026-12-16T01:30:00Z'))).toBe(false);

    const london = quiet({ quietZone: 'Europe/London' });
    expect(inQuietHours(london, at('2026-01-15T21:30:00Z'))).toBe(false);
    expect(inQuietHours(london, at('2026-07-15T21:30:00Z'))).toBe(true);
    expect(inQuietHours(london, at('2026-07-16T06:30:00Z'))).toBe(false);
  });

  it('are off when turned off, or without a zone', () => {
    const night = at('2026-12-15T23:00:00Z');
    expect(inQuietHours(quiet({ quietHours: false }), night)).toBe(false);
    expect(inQuietHours(quiet({ quietZone: null }), night)).toBe(false);
  });

  it('know a time and a time zone when they see one', () => {
    expect(['00:00', '09:05', '23:59'].every(isClockTime)).toBe(true);
    expect(['24:00', '9:05', '12:60', '12:30\n', '', 7].some(isClockTime)).toBe(
      false,
    );
    expect(isTimeZone('Asia/Calcutta')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
    expect(isTimeZone(null)).toBe(false);
  });
});
