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

/**
 * Formatters are slow to make (`toLocaleTimeString` makes one on every call) and the chat list
 * needs one for every row, so these are kept until the clock's offset changes.
 */
let formats: { offset: number; time: Intl.DateTimeFormat; day: Intl.DateTimeFormat } | undefined;

/** A row's last activity: a time today, "Yesterday", or a short date. */
export function shortWhen(raw: string | null | undefined, now = new Date()): string {
  if (!raw) {
    return '';
  }
  const offset = now.getTimezoneOffset();
  if (formats?.offset !== offset) {
    formats = {
      offset,
      // The same 24-hour format as the message bubbles.
      time: new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      day: new Intl.DateTimeFormat([], { day: 'numeric', month: 'short' }),
    };
  }
  const at = new Date(raw);
  const day = at.toDateString();
  if (day === now.toDateString()) {
    return formats.time.format(at);
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return day === yesterday.toDateString() ? 'Yesterday' : formats.day.format(at);
}
