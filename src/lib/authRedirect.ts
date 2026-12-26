// AuthKit deliberately preserves the callback pathname and only strips the
// code/state query parameters. Finish the navigation once WorkOS has consumed
// the code, without introducing a second page or reloading the app.

/**
 * True for the configured authentication callback path, which ordinary SPA
 * navigation must preserve until AuthKit has consumed its code.
 */
export function isAuthCallbackPath(
  pathname: string,
  callbackPath = "/callback",
): boolean {
  const normalize = (path: string) => path.replace(/\/+$/, "") || "/";
  return normalize(pathname) === normalize(callbackPath);
}

/** Canonicalize an OAuth return after AuthKit settles; unrelated routes stay put. */
export function authCleanupUrl(
  currentHref: string,
  callbackPath = "/callback",
): string | null {
  const current = new URL(currentHref);
  if (!isAuthCallbackPath(current.pathname, callbackPath)) return null;
  current.pathname = "/";
  current.search = "";
  current.hash = "";
  return current.href;
}
