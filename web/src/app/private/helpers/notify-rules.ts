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
