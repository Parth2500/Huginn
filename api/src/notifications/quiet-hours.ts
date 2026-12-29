/** Do not disturb on a schedule: the same hours every day, on the clock of one time zone. */
export interface QuietHours {
  quietHours: boolean;
  /** "HH:MM". An end before the start is on the next day. */
  quietStart: string;
  quietEnd: string;
  /** IANA name, such as "Asia/Kolkata"; null until quiet hours are first turned on. */
  quietZone: string | null;
}

/** Building a formatter is slow, and a message may ask for many people in the same few zones. */
const clocks = new Map<string, Intl.DateTimeFormat>();
const MAX_CLOCKS = 500;

function clock(zone: string): Intl.DateTimeFormat {
  let format = clocks.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    // Names differ in case only by choice of the client, so the number of keys needs a limit.
    if (clocks.size >= MAX_CLOCKS) {
      clocks.clear();
    }
    clocks.set(zone, format);
  }
  return format;
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const isClockTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Whether `now` is in their quiet hours. The end itself is not. */
export function inQuietHours(quiet: QuietHours, now: Date): boolean {
  if (!quiet.quietHours || !quiet.quietZone) {
    return false;
  }
  // "HH:MM" sorts as time does.
  const time = clock(quiet.quietZone).format(now);
  const { quietStart: start, quietEnd: end } = quiet;
  return start < end
    ? time >= start && time < end
    : time >= start || time < end;
}
