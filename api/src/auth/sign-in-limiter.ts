import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { isIPv6 } from 'net';

/** Failed sign-ins are counted for this long, from the first one. */
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Wrong passwords for one email, from anywhere. */
export const MAX_FAILURES_PER_EMAIL = 10;
/** Wrong passwords from one address, over all emails. Higher, because a household shares one. */
export const MAX_FAILURES_PER_ADDRESS = 50;

/**
 * Express's `trust proxy`: only proxies on this machine or a private network (nginx, Tailscale
 * Serve) may name the client in X-Forwarded-For.
 */
export const TRUSTED_PROXIES = 'loopback, linklocal, uniquelocal';

interface Failures {
  count: number;
  endsAt: number;
}

/** Too many wrong passwords. `retryAfter` is in seconds, for the Retry-After header. */
export class TooManySignInsError extends HttpException {
  constructor(readonly retryAfter: number) {
    const minutes = Math.ceil(retryAfter / 60);
    super(
      `Too many sign-in attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Caps password guessing. The counts live in this process, so a restart clears them and a second
 * API server would keep its own.
 */
@Injectable()
export class SignInLimiter {
  private readonly failures = new Map<string, Failures>();
  private nextSweep = 0;

  /**
   * Call before checking a password. It counts the attempt as failed straight away, so guesses
   * sent all at once can't slip past the limit. Call `succeeded` if the password was right.
   */
  attempt(email: string, address: string): void {
    const now = Date.now();
    this.sweep(now);
    const limits: [string, number][] = [
      [emailKey(email), MAX_FAILURES_PER_EMAIL],
      [addressKey(address), MAX_FAILURES_PER_ADDRESS],
    ];
    const blockedUntil = Math.max(
      0,
      ...limits.map(([key, max]) => {
        const entry = this.current(key, now);
        return entry && entry.count >= max ? entry.endsAt : 0;
      }),
    );
    // A refused attempt isn't counted, so retrying never makes the wait longer.
    if (blockedUntil) {
      throw new TooManySignInsError(Math.ceil((blockedUntil - now) / 1000));
    }
    for (const [key] of limits) {
      const entry = this.current(key, now);
      if (entry) {
        entry.count++;
      } else {
        this.failures.set(key, { count: 1, endsAt: now + SIGN_IN_WINDOW_MS });
      }
    }
  }

  /**
   * Forgets the email's failures. The address only gets this attempt back: otherwise signing in
   * to an account of one's own would reset the count for guessing at others.
   */
  succeeded(email: string, address: string): void {
    this.failures.delete(emailKey(email));
    const entry = this.failures.get(addressKey(address));
    if (entry && entry.count > 0) {
      entry.count--;
    }
  }

  private current(key: string, now: number): Failures | undefined {
    const entry = this.failures.get(key);
    return entry && entry.endsAt > now ? entry : undefined;
  }

  /** Drops finished windows now and then, so the map doesn't grow forever. */
  private sweep(now: number): void {
    if (now < this.nextSweep) {
      return;
    }
    this.nextSweep = now + 60 * 1000;
    for (const [key, entry] of this.failures) {
      if (entry.endsAt <= now) {
        this.failures.delete(key);
      }
    }
  }
}

/** The same form the account is looked up by. */
const emailKey = (email: string) => `email:${email.trim().toLowerCase()}`;

/** An IPv6 customer usually holds a whole /64, so its addresses count as one. */
function addressKey(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').split('%')[0];
  if (!isIPv6(plain)) {
    return `address:${plain}`;
  }
  const [head, tail] = plain.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const gap = plain.includes('::') ? 8 - start.length - end.length : 0;
  const groups = [...start, ...Array<string>(gap).fill('0'), ...end];
  return `address:${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}`;
}
