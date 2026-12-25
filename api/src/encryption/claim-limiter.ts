import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const CLAIM_WINDOW_MS = 60 * 60 * 1000;
/** Claims of one person's key packages by one other person, per window. */
export const MAX_CLAIMS_PER_PERSON = 20;

export class TooManyClaimsError extends HttpException {
  constructor(readonly retryAfter: number) {
    super('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }
}

/**
 * Stops one account from using up someone's key packages.
 * shortcut: counts live in this process, like SignInLimiter's; share them once there are two API servers.
 */
@Injectable()
export class ClaimLimiter {
  private readonly claims = new Map<
    string,
    { count: number; endsAt: number }
  >();
  private nextSweep = 0;

  /** Counts one claim of each person, or throws and counts none. */
  attempt(claimerId: number, userIds: number[]): void {
    const now = Date.now();
    this.sweep(now);
    const keys = userIds.map((id) => `${claimerId}:${id}`);
    const full = keys
      .map((key) => this.claims.get(key))
      .filter((e) => e && e.endsAt > now && e.count >= MAX_CLAIMS_PER_PERSON);
    if (full.length) {
      const until = Math.max(...full.map((entry) => entry.endsAt));
      throw new TooManyClaimsError(Math.ceil((until - now) / 1000));
    }
    for (const key of keys) {
      const entry = this.claims.get(key);
      if (entry && entry.endsAt > now) {
        entry.count++;
      } else {
        this.claims.set(key, { count: 1, endsAt: now + CLAIM_WINDOW_MS });
      }
    }
  }

  /** Forgets finished windows now and then, so the map doesn't grow forever. */
  private sweep(now: number): void {
    if (now < this.nextSweep) {
      return;
    }
    this.nextSweep = now + 60 * 1000;
    for (const [key, entry] of this.claims) {
      if (entry.endsAt <= now) {
        this.claims.delete(key);
      }
    }
  }
}
