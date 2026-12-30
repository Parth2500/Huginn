import { pendingReturn, returnAfterSignIn, takeReturn } from './return-to';

describe('returning to an invite link after signing in', () => {
  beforeEach(() => sessionStorage.clear());

  it('goes back to the link once', () => {
    expect(takeReturn()).toBeNull();
    returnAfterSignIn('/join/aB3-_x');
    expect(pendingReturn()).toBe('/join/aB3-_x');
    expect(takeReturn()).toBe('/join/aB3-_x');
    expect(takeReturn()).toBeNull();
  });

  it('follows nothing but an invite link', () => {
    for (const url of ['https://example.com/join/a', '//example.com', '/join/../private', '/join/a?x=1', '/private/dashboard']) {
      returnAfterSignIn(url);
      expect(takeReturn()).toBeNull();
    }
  });
});
