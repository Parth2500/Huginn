import {
  MAX_FAILURES_PER_ADDRESS,
  MAX_FAILURES_PER_EMAIL,
  SIGN_IN_WINDOW_MS,
  SignInLimiter,
  TooManySignInsError,
} from './sign-in-limiter';

describe('SignInLimiter', () => {
  let limiter: SignInLimiter;
  const fail = (times: number, email: string, address = '203.0.113.1') => {
    for (let i = 0; i < times; i++) {
      limiter.attempt(email, address);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    limiter = new SignInLimiter();
  });
  afterEach(() => vi.useRealTimers());

  it('caps one email however it is written and wherever the guesses come from', () => {
    for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
      limiter.attempt('cora@e2e.test', `203.0.113.${i}`);
    }
    expect(() => limiter.attempt(' Cora@E2E.test', '198.51.100.1')).toThrow(
      TooManySignInsError,
    );
    expect(() => limiter.attempt('dax@e2e.test', '198.51.100.1')).not.toThrow();
  });

  it('caps one address over many emails', () => {
    for (let i = 0; i < MAX_FAILURES_PER_ADDRESS; i++) {
      limiter.attempt(`person${i}@e2e.test`, '203.0.113.1');
    }
    expect(() => limiter.attempt('new@e2e.test', '203.0.113.1')).toThrow(
      TooManySignInsError,
    );
    expect(() => limiter.attempt('new@e2e.test', '203.0.113.2')).not.toThrow();
  });

  it('counts an IPv6 /64 as one address', () => {
    for (let i = 0; i < MAX_FAILURES_PER_ADDRESS; i++) {
      limiter.attempt(
        `person${i}@e2e.test`,
        `2001:db8:0:1::${(i + 1).toString(16)}`,
      );
    }
    expect(() =>
      limiter.attempt('new@e2e.test', '2001:db8:0:1:a:b:c:d'),
    ).toThrow(TooManySignInsError);
    expect(() =>
      limiter.attempt('new@e2e.test', '2001:db8:0:2::1'),
    ).not.toThrow();
  });

  it('opens again when the window ends, and retrying does not extend it', () => {
    fail(MAX_FAILURES_PER_EMAIL, 'cora@e2e.test');
    vi.advanceTimersByTime(SIGN_IN_WINDOW_MS - 60_000);
    let refused: unknown;
    try {
      fail(1, 'cora@e2e.test');
    } catch (error) {
      refused = error;
    }
    expect(refused).toMatchObject({
      retryAfter: 60,
      message: 'Too many sign-in attempts. Try again in 1 minute.',
    });
    vi.advanceTimersByTime(60_000);
    expect(() => fail(1, 'cora@e2e.test')).not.toThrow();
  });

  it('forgets the email on success, but not what the address did to others', () => {
    fail(MAX_FAILURES_PER_EMAIL - 1, 'cora@e2e.test');
    limiter.attempt('cora@e2e.test', '203.0.113.1');
    limiter.succeeded('cora@e2e.test', '203.0.113.1');
    // The address is still at 9, so 41 more reach its limit.
    for (
      let i = MAX_FAILURES_PER_EMAIL - 1;
      i < MAX_FAILURES_PER_ADDRESS;
      i++
    ) {
      limiter.attempt(`person${i}@e2e.test`, '203.0.113.1');
    }
    expect(() => fail(1, 'cora@e2e.test')).toThrow(TooManySignInsError);
    expect(() => fail(1, 'cora@e2e.test', '203.0.113.2')).not.toThrow();
  });
});
