import type { Doc } from "./_generated/dataModel";

export function adjacentSnapshot(
  current: Doc<"snapshots">,
  previous: Doc<"snapshots"> | null,
): Doc<"snapshots"> | null {
  if (!previous) return null;
  if (previous.sessionId !== current.sessionId) return null;
  if (previous.displayId !== current.displayId) return null;
  if (previous.takenAt >= current.takenAt) return null;
  return previous;
}

/** Human-readable, measured offset between two captured frames. */
export function adjacentIntervalMs(
  current: Doc<"snapshots">,
  previous: Doc<"snapshots"> | null,
): number {
  return previous ? Math.max(0, current.takenAt - previous.takenAt) : 0;
}
