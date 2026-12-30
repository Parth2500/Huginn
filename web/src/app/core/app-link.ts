/** On an Android phone: the address that opens an invite link's page (`/join/<code>`) in the Huginn app. */
export function appLink(path: string): string | null {
  if (!/Android/.test(navigator.userAgent)) {
    return null;
  }
  return `io.github.parth2500.huginn://join?link=${encodeURIComponent(location.origin + path)}`;
}
