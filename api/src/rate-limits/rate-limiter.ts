import { Injectable } from '@nestjs/common';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

interface Limit {
  /** How many may come at once. */
  burst: number;
  /** Seconds until one more is allowed, once the burst is used up. */
  every: number;
  /** What the person is told. */
  message: string;
}

/** Sign-ups from one address in a burst, and then per hour. */
const signUps = () => Number(process.env.SIGN_UPS_PER_HOUR) || 20;

/**
 * Set well above what a person does, so only scripts meet them. Clients wait out the short ones
 * by themselves (`retryAfter`), so an outbox that empties after a day offline just slows down.
 */
const LIMITS = {
  /** Every request over the socket, on top of its own limit. */
  request: {
    burst: 600,
    every: 1 / 50,
    message: "You're doing that too fast.",
  },
  /** Sending and editing. */
  message: { burst: 60, every: 1, message: "You're sending too fast." },
  /** Key changes of encrypted chats: each may store some 170 kB for every member. */
  commit: {
    burst: 60,
    every: 1,
    message: "You're changing encryption keys too fast.",
  },
  /** First messages: how a spammer reaches strangers. */
  newChat: {
    burst: 20,
    every: 3 * MINUTE,
    message: "You've started a lot of new chats.",
  },
  /** Joining by invite link: each join posts a line to everyone, and leaving makes room for another. */
  join: {
    burst: 20,
    every: MINUTE,
    message: "You've joined a lot of groups.",
  },
  /** Over the limit, typing is dropped without a word. */
  typing: { burst: 10, every: 1, message: "You're typing too fast." },
  /** Looking people up. Slow enough that copying the whole directory isn't practical. */
  search: { burst: 30, every: 0.5, message: "You're searching too fast." },
  /** "Is this username free?", which works without an account. */
  usernameCheck: {
    burst: 30,
    every: 1,
    message: "You're checking usernames too fast.",
  },
  report: {
    burst: 20,
    every: 3 * MINUTE,
    message: "You've sent a lot of reports.",
  },
  signUp: {
    get burst() {
      return signUps();
    },
    get every() {
      return HOUR / signUps();
    },
    message: 'Too many sign-ups from your network.',
  },
} satisfies Record<string, Limit>;

export type LimitName = keyof typeof LIMITS;

/** Over a limit. `retryAfter` is in whole seconds; the message is fit to show. */
export class RateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfter: number,
  ) {
    super(`${message} Try again in ${waitWords(retryAfter)}.`);
  }
}

interface Bucket {
  used: number;
  at: number;
  /** When it will be empty again, and can be forgotten. */
  freeAt: number;
}

/**
 * Leaky buckets: each use adds one, and they drain at a steady rate. The counts live in this
 * process, so a restart clears them and a second API server would keep its own.
 */
@Injectable()
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private nextSweep = 0;

  /** Counts one use by `who`, or throws RateLimitError. A refused use isn't counted. */
  take(name: LimitName, who: string | number): void {
    const { burst, every, message }: Limit = LIMITS[name];
    const now = Date.now();
    this.sweep(now);
    const key = `${name}:${who}`;
    const bucket = this.buckets.get(key);
    const drained = bucket ? Math.max(0, now - bucket.at) / 1000 / every : 0;
    const used = bucket ? Math.max(0, bucket.used - drained) : 0;
    // The margin is for rounding: a wait we announced is always long enough.
    const over = used + 1 - burst;
    if (over > 1e-6) {
      throw new RateLimitError(message, Math.max(1, Math.ceil(over * every)));
    }
    this.buckets.set(key, {
      used: used + 1,
      at: now,
      freeAt: now + (used + 1) * every * 1000,
    });
  }

  /** Drops empty buckets now and then, so the map doesn't grow forever. */
  private sweep(now: number): void {
    if (now < this.nextSweep) {
      return;
    }
    this.nextSweep = now + MINUTE * 1000;
    for (const [key, { freeAt }] of this.buckets) {
      if (freeAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}

function waitWords(seconds: number): string {
  const [count, unit] =
    seconds < MINUTE
      ? [seconds, 'second']
      : [Math.ceil(seconds / MINUTE), 'minute'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}
