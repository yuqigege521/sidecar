export const MAX_RECONNECT_ATTEMPTS = 3;

/** Bounded exponential backoff, instead of restarting into a failing loop. */
export function nextReconnectAttempt(current: number): {
  attempt: number;
  delayMs: number;
} | null {
  const previous = Math.max(0, Math.floor(current));
  if (previous >= MAX_RECONNECT_ATTEMPTS) return null;
  return { attempt: previous + 1, delayMs: 1000 * 2 ** (previous === 0 ? 0 : previous) };
}
