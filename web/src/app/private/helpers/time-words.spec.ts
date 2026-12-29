import { dayAndTime, deviceName, shortWhen } from './time-words';

describe('shortWhen', () => {
  const now = new Date(2026, 2, 1, 15, 0);
  const said = (...at: [number, number, number, number, number]) => shortWhen(new Date(...at).toISOString(), now);
  const words = (options: Intl.DateTimeFormatOptions, ...at: [number, number, number, number, number]) =>
    new Intl.DateTimeFormat([], options).format(new Date(...at));

  it('is a 24-hour time today, then Yesterday, then a short date', () => {
    expect(said(2026, 2, 1, 0, 5)).toBe('00:05');
    expect(said(2026, 2, 1, 14, 2)).toBe('14:02');
    expect(said(2026, 1, 28, 0, 0)).toBe('Yesterday');
    expect(said(2026, 1, 27, 23, 59)).toBe(words({ day: 'numeric', month: 'short' }, 2026, 1, 27, 23, 59));
    expect(said(2025, 2, 1, 14, 2)).toBe(words({ day: 'numeric', month: 'short' }, 2025, 2, 1, 14, 2));
  });

  it('is empty for a chat with no messages', () => {
    expect(shortWhen(undefined)).toBe('');
  });
});

describe('dayAndTime', () => {
  const now = new Date(2026, 11, 24, 15, 0);
  const said = (...at: [number, number, number, number, number]) => dayAndTime(new Date(...at).toISOString(), now);

  it('names today and yesterday, then the date, then the year too', () => {
    expect(said(2026, 11, 24, 14, 2)).toBe('today at 14:02');
    expect(said(2026, 11, 23, 23, 59)).toBe('yesterday at 23:59');
    expect(said(2026, 11, 3, 8, 5)).toBe('3 December at 08:05');
    expect(said(2025, 11, 24, 14, 2)).toBe('24 December 2025 at 14:02');
  });
});

describe('deviceName', () => {
  it('reads the browser and system, most specific first', () => {
    const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    expect(deviceName(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`)).toBe('Chrome on Windows');
    expect(deviceName(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Edg/140.0`)).toBe('Edge on Windows');
    expect(deviceName(`Mozilla/5.0 (Linux; Android 14; Pixel 6a) ${chrome}`)).toBe('Chrome on Android');
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1')).toBe('Safari on iPhone');
    expect(deviceName('okhttp/4.12.0')).toBe('Huginn for Android');
    expect(deviceName(null)).toBe('Unknown device');
  });
});
