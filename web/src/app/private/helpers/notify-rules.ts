import { NotificationSettings } from 'src/app/models/chat.interface';

/** What a tab does with a `notify`: you're reading it, you can see Huginn, or you can't. */
export function notifyAction(looking: boolean, visible: boolean): 'nothing' | 'sound' | 'system' {
  return looking ? 'nothing' : visible ? 'sound' : 'system';
}

/** The permission banner's memory of "Not now" (ux-design.md §5.1). */
export interface Snooze {
  dismissals: number;
  until: number;
}

const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

export const dismiss = (snooze: Snooze, now: number): Snooze => ({
  dismissals: snooze.dismissals + 1,
  until: now + SNOOZE_MS,
});

/** Hidden for 7 days after "Not now", and for good after the second one. */
export const bannerAllowed = (snooze: Snooze, now: number) =>
  snooze.dismissals < 2 && now >= snooze.until;

/** The VAPID public key, as `pushManager.subscribe` wants it. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export type DndChoice = '1h' | '8h' | 'tomorrow';

/** When do not disturb ends. "Until tomorrow" is 8 in the morning, local time. */
export function dndEnd(choice: DndChoice, now: Date): string {
  const end = new Date(now);
  if (choice === 'tomorrow') {
    end.setDate(end.getDate() + 1);
    end.setHours(8, 0, 0, 0);
  } else {
    end.setHours(end.getHours() + (choice === '1h' ? 1 : 8));
  }
  return end.toISOString();
}

/** What a clock in `zone` shows, as "HH:MM"; null if this browser doesn't know the zone. */
function clockIn(zone: string, now: Date): string | null {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now);
  } catch {
    return null;
  }
}

type Quiet = Pick<NotificationSettings, 'quietHours' | 'quietStart' | 'quietEnd' | 'quietZone'>;

/** Whether it is now their quiet hours (the api's quiet-hours.ts). An end before the start is on the next day. */
export function inQuietHours(quiet: Quiet, now: Date): boolean {
  const time = quiet.quietHours && quiet.quietZone ? clockIn(quiet.quietZone, now) : null;
  if (time === null) {
    return false;
  }
  const { quietStart: start, quietEnd: end } = quiet;
  return start < end ? time >= start && time < end : time >= start || time < end;
}

export const dndActive = ({ dndUntil }: Pick<NotificationSettings, 'dndUntil'>, now: Date) =>
  !!dndUntil && Date.parse(dndUntil) > now.getTime();

/** Nothing rings in do not disturb, whether it was turned on by hand or by schedule. */
export const mayDisturb = (settings: Quiet & Pick<NotificationSettings, 'dndUntil'>, now: Date) =>
  !dndActive(settings, now) && !inQuietHours(settings, now);

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Whether two zones show the same time, now and half a year from now. Names can't tell: browsers
 * call the same zone Asia/Calcutta or Asia/Kolkata.
 */
export function sameClock(a: string, b: string, now: Date): boolean {
  const later = new Date(now.getTime() + 182 * 24 * 60 * 60 * 1000);
  return a === b || [now, later].every((at) => clockIn(a, at) === clockIn(b, at));
}

/** "India Standard Time", or the zone's own name where the browser has no better one. */
export function zoneName(zone: string, now: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'long' }).formatToParts(now);
    return parts.find((part) => part.type === 'timeZoneName')?.value ?? zone;
  } catch {
    return zone;
  }
}
