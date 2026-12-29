import {
  ClaimLimiter,
  MAX_CLAIMS_PER_CLAIMER,
  TooManyClaimsError,
} from './claim-limiter';

describe('ClaimLimiter', () => {
  it('caps how many people one account can claim for, and leaves others alone', () => {
    const limiter = new ClaimLimiter();
    const people = Array.from({ length: 200 }, (_, i) => i + 1);
    for (let i = 0; i < MAX_CLAIMS_PER_CLAIMER / 200; i++) {
      limiter.attempt(
        1,
        people.map((id) => id + i * 200),
      );
    }
    expect(() => limiter.attempt(1, [9999])).toThrow(TooManyClaimsError);
    expect(() => limiter.attempt(2, people)).not.toThrow();
  });
});
