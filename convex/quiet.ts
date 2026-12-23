// Pure helpers for "quiet hours": the friend should not start a conversation
// during the user's night. No Convex or Node APIs so they can be unit tested.

export const DEFAULT_QUIET_START_HOUR = 23;
export const DEFAULT_QUIET_END_HOUR = 8;

export type QuietSettings = {
  /** Result of `new Date().getTimezoneOffset()` (minutes to add to local to get UTC). */
  tzOffsetMinutes?: number;
  quietHoursEnabled?: boolean;
  quietStartHour?: number;
  quietEndHour?: number;
};

function clampHour(hour: number | undefined, fallback: number): number {
  if (typeof hour !== "number" || !Number.isFinite(hour)) return fallback;
  return Math.max(0, Math.min(23, Math.round(hour)));
}

/** Local minute-of-day (0..1439) at a UTC timestamp for a tz offset. */
export function localMinuteOfDay(
  nowMs: number,
  tzOffsetMinutes: number | undefined,
): number {
  const offset =
    typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)
      ? tzOffsetMinutes
      : 0;
  const utcMinutes = Math.floor(nowMs / 60_000) % 1440;
  return (((utcMinutes - offset) % 1440) + 1440) % 1440;
}

function windowFor(settings: QuietSettings): {
  startMin: number;
  endMin: number;
} {
  const startHour = clampHour(settings.quietStartHour, DEFAULT_QUIET_START_HOUR);
  const endHour = clampHour(settings.quietEndHour, DEFAULT_QUIET_END_HOUR);
  return { startMin: startHour * 60, endMin: endHour * 60 };
}

/**
 * True when `nowMs` falls inside the user's quiet window (start inclusive,
 * end exclusive, wrapping across midnight when start > end).
 */
export function inQuietHours(settings: QuietSettings, nowMs: number): boolean {
  if (settings.quietHoursEnabled === false) return false;
  const { startMin, endMin } = windowFor(settings);
  if (startMin === endMin) return false;
  const minute = localMinuteOfDay(nowMs, settings.tzOffsetMinutes);
  if (startMin < endMin) return minute >= startMin && minute < endMin;
  return minute >= startMin || minute < endMin;
}

/**
 * Milliseconds until the quiet window ends (0 when not in quiet hours). Used
 * to reschedule a follow-up that would otherwise fire at night.
 */
export function msUntilQuietEnd(settings: QuietSettings, nowMs: number): number {
  if (!inQuietHours(settings, nowMs)) return 0;
  const { endMin } = windowFor(settings);
  const minute = localMinuteOfDay(nowMs, settings.tzOffsetMinutes);
  let remaining = endMin - minute;
  if (remaining <= 0) remaining += 1440;
  // Add a small margin so we land just after the window, not on its edge.
  return remaining * 60_000 + 5 * 60_000;
}
