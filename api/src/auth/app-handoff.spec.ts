import { createHash } from 'crypto';
import { AppHandoff, HANDOFF_TTL_MS, isChallenge } from './app-handoff';

const verifier = 'a-verifier-only-the-app-knows';
const challenge = createHash('sha256').update(verifier).digest('base64url');
const identity = { issuer: 'https://idp.test', subject: 'ana', email: null };

describe('AppHandoff', () => {
  afterEach(() => vi.useRealTimers());

  it('gives the identity once, to whoever has the verifier', () => {
    const handoff = new AppHandoff();
    const code = handoff.start(challenge, identity);
    expect(handoff.finish(code, verifier)).toEqual(identity);
    expect(handoff.finish(code, verifier)).toBeNull();
  });

  it('refuses a wrong verifier and then the code itself', () => {
    const handoff = new AppHandoff();
    const code = handoff.start(challenge, identity);
    expect(handoff.finish(code, 'a guess')).toBeNull();
    expect(handoff.finish(code, verifier)).toBeNull();
    expect(handoff.finish(undefined, verifier)).toBeNull();
  });

  it('refuses a code that has expired', () => {
    vi.useFakeTimers();
    const handoff = new AppHandoff();
    const code = handoff.start(challenge, identity);
    vi.advanceTimersByTime(HANDOFF_TTL_MS);
    expect(handoff.finish(code, verifier)).toBeNull();
  });

  it('knows a challenge when it sees one', () => {
    expect(isChallenge(challenge)).toBe(true);
    expect(isChallenge('short')).toBe(false);
    expect(isChallenge([challenge])).toBe(false);
  });
});
