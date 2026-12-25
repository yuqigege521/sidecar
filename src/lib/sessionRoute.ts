import type { Id } from "../../convex/_generated/dataModel";

const SESSION_PATH = /^\/s\/([A-Za-z0-9_-]{6,100})\/?$/;

/** Stable /s/:id links remain opaque; the backend still checks ownership. */
export function sessionIdFromPath(pathname: string): Id<"sessions"> | null {
  const match = SESSION_PATH.exec(pathname);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return /^[A-Za-z0-9_-]{6,100}$/.test(id) ? (id as Id<"sessions">) : null;
}

export function sessionPath(id: Id<"sessions">): string {
  return `/s/${encodeURIComponent(id)}`;
}

/** Browser back/forward state; never trust a destination from OAuth/user input. */
export function readSessionSelection(): Id<"sessions"> | null {
  if (typeof window === "undefined") return null;
  return sessionIdFromPath(window.location.pathname);
}
