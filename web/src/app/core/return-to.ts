/** Where to go once signed in. It lives in the tab, so it survives the trip to Heimdall and back. */
const KEY = 'huginn.returnTo';

export function returnAfterSignIn(url: string) {
  try {
    sessionStorage.setItem(KEY, url);
  } catch {
    // Storage blocked: they sign in, then open the link again.
  }
}

/** The address of an invite link that is waiting for a sign-in, if any. */
export function pendingReturn(): string | null {
  try {
    const url = sessionStorage.getItem(KEY);
    // Only a path of ours that waits for this: never an address someone else put there.
    return url && /^\/join\/[\w-]+$/.test(url) ? url : null;
  } catch {
    return null;
  }
}

/** The same, once: the next sign-in goes to the chats again. */
export function takeReturn(): string | null {
  const url = pendingReturn();
  if (url) {
    sessionStorage.removeItem(KEY);
  }
  return url;
}
