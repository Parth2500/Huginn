import { LimitName, RateLimitError, RateLimiter } from './rate-limiter';

describe('RateLimiter', () => {
  let limiter: RateLimiter;
  /** How many of `tries` get through. */
  const passed = (name: LimitName, who: string | number, tries: number) => {
    let count = 0;
    for (let i = 0; i < tries; i++) {
      try {
        limiter.take(name, who);
        count++;
      } catch (error) {
        expect(error).toBeInstanceOf(RateLimitError);
      }
    }
    return count;
  };
  const refusal = (name: LimitName, who: string | number) => {
    try {
      limiter.take(name, who);
    } catch (error) {
      return error as RateLimitError;
    }
    return undefined;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    limiter = new RateLimiter();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('allows a burst, then a steady rate, for each person and limit apart', () => {
    expect(passed('message', 1, 70)).toBe(60);
    expect(passed('message', 2, 1)).toBe(1);
    expect(passed('search', 1, 1)).toBe(1);
    vi.advanceTimersByTime(5000);
    expect(passed('message', 1, 70)).toBe(5);
    vi.advanceTimersByTime(3_600_000);
    expect(passed('message', 1, 70)).toBe(60);
  });

  it('says how long to wait, and that wait is always enough', () => {
    for (const name of ['message', 'search', 'newChat', 'request'] as const) {
      for (let round = 0; round < 50; round++) {
        passed(name, 1, 700);
        vi.advanceTimersByTime(137);
        const refused = refusal(name, 1);
        if (refused) {
          vi.advanceTimersByTime(refused.retryAfter * 1000);
          expect(refusal(name, 1)).toBeUndefined();
        }
      }
    }
  });

  it('words the wait', () => {
    passed('message', 1, 60);
    expect(refusal('message', 1)?.message).toBe(
      "You're sending too fast. Try again in 1 second.",
    );
    passed('newChat', 1, 20);
    expect(refusal('newChat', 1)).toMatchObject({
      message: "You've started a lot of new chats. Try again in 3 minutes.",
      retryAfter: 180,
    });
  });

  it('takes the number of sign-ups from the settings', () => {
    vi.stubEnv('SIGN_UPS_PER_HOUR', '3');
    expect(passed('signUp', 'address:203.0.113.1', 5)).toBe(3);
    vi.advanceTimersByTime(20 * 60_000);
    expect(passed('signUp', 'address:203.0.113.1', 5)).toBe(1);
  });

  it('forgets people who have been quiet', () => {
    passed('message', 1, 60);
    passed('message', 2, 1);
    vi.advanceTimersByTime(60_000);
    limiter.take('message', 3);
    expect(limiter['buckets'].size).toBe(1);
  });
});
