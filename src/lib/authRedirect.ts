// AuthKit deliberately preserves the callback pathname and only strips the
// code/state query parameters. Finish the navigation once WorkOS has consumed
// the code, without introducing a second page or reloading the app.

/**
 * Return the canonical home URL for a completed auth callback, or null when
 * this URL is not our callback. Never trust a URL supplied in OAuth `state`:
 * returnTo-style values can otherwise create an open-redirect vulnerability.
 */
export function authCleanupUrl(
  currentHref: string,
  callbackPath = "/callback",
): string | null {
  const current = new URL(currentHref);
  const normalize = (path: string) => path.replace(/\/+$/, "") || "/";
  if (normalize(current.pathname) !== normalize(callbackPath)) return null;
  current.pathname = "/";
  current.search = "";
  current.hash = "";
  return current.href;
}
