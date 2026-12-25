import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const CLAIM_WINDOW_MS = 60 * 60 * 1000;
/** Claims of one person's key packages by one other person, per window. */
export const MAX_CLAIMS_PER_PERSON = 20;

/** People one account can claim for in all, per window. This also bounds what is kept here. */
export const MAX_CLAIMS_PER_CLAIMER = 1000;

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
    const wanted = [
      { key: `${claimerId}`, add: userIds.length, max: MAX_CLAIMS_PER_CLAIMER },
      ...userIds.map((id) => ({
        key: `${claimerId}:${id}`,
        add: 1,
        max: MAX_CLAIMS_PER_PERSON,
      })),
    ];
    const full = wanted
      .filter(({ key, add, max }) => {
        const entry = this.claims.get(key);
        return entry && entry.endsAt > now && entry.count + add > max;
      })
      .map(({ key }) => this.claims.get(key));
    if (full.length) {
      const until = Math.max(...full.map((entry) => entry.endsAt));
      throw new TooManyClaimsError(Math.ceil((until - now) / 1000));
    }
    for (const { key, add } of wanted) {
      const entry = this.claims.get(key);
      if (entry && entry.endsAt > now) {
        entry.count += add;
      } else {
        this.claims.set(key, { count: add, endsAt: now + CLAIM_WINDOW_MS });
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
