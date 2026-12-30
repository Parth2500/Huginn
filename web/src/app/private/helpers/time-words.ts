import { formatDate } from '@angular/common';

/** "today at 14:02", "yesterday at 09:15", "3 December at 18:40" (24-hour, as everywhere). */
export function dayAndTime(iso: string, now = new Date(), locale = 'en-US'): string {
  const at = new Date(iso);
  const time = formatDate(at, 'HH:mm', locale);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (at.toDateString() === now.toDateString()) {
    return `today at ${time}`;
  }
  if (at.toDateString() === yesterday.toDateString()) {
    return `yesterday at ${time}`;
  }
  const day = formatDate(at, at.getFullYear() === now.getFullYear() ? 'd MMMM' : 'd MMMM y', locale);
  return `${day} at ${time}`;
}

/** For a list: "14:02" today, "3 Dec" this year, "3 Dec 2025" before that. */
export function shortWhen(iso: string, now = new Date(), locale = 'en-US'): string {
  const at = new Date(iso);
  const format =
    at.toDateString() === now.toDateString() ? 'HH:mm' : at.getFullYear() === now.getFullYear() ? 'd MMM' : 'd MMM y';
  return formatDate(at, format, locale);
}

/** A readable name for a signed-in device, from its browser or app signature. */
export function deviceName(userAgent: string | null): string {
  const ua = userAgent ?? '';
  if (/okhttp|huginn/i.test(ua)) {
    return 'Huginn for Android';
  }
  const find = (names: [string, string][]) => names.find(([mark]) => ua.includes(mark))?.[1];
  // Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
  const browser = find([
    ['Edg', 'Edge'],
    ['OPR', 'Opera'],
    ['Firefox', 'Firefox'],
    ['FxiOS', 'Firefox'],
    ['CriOS', 'Chrome'],
    ['Chrome', 'Chrome'],
    ['Safari', 'Safari'],
  ]);
  const system = find([
    ['Android', 'Android'],
    ['iPhone', 'iPhone'],
    ['iPad', 'iPad'],
    ['Windows', 'Windows'],
    ['Mac OS', 'Mac'],
    ['CrOS', 'ChromeOS'],
    ['Linux', 'Linux'],
  ]);
  return browser ? (system ? `${browser} on ${system}` : browser) : 'Unknown device';
}
