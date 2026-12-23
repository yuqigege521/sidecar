import { describe, expect, it } from "vitest";
import { inQuietHours, localMinuteOfDay, msUntilQuietEnd } from "./quiet";

const utc = (iso: string) => Date.parse(iso);

describe("localMinuteOfDay", () => {
  it("computes local minutes from the browser timezone offset", () => {
    // 23:30 UTC with offset 0 → 23:30
    expect(localMinuteOfDay(utc("2026-12-23T23:30:00Z"), 0)).toBe(23 * 60 + 30);
    // 15:30 UTC, UTC+8 (getTimezoneOffset = -480) → 23:30
    expect(localMinuteOfDay(utc("2026-12-23T15:30:00Z"), -480)).toBe(23 * 60 + 30);
    // 00:30 UTC, UTC-5 (getTimezoneOffset = 300) → 19:30 previous day
    expect(localMinuteOfDay(utc("2026-12-24T00:30:00Z"), 300)).toBe(19 * 60 + 30);
  });

  it("treats a missing offset as UTC", () => {
    expect(localMinuteOfDay(utc("2026-12-23T07:00:00Z"), undefined)).toBe(7 * 60);
  });
});

describe("inQuietHours", () => {
  const night = { tzOffsetMinutes: 0 };

  it("defaults to 23:00–08:00 local", () => {
    expect(inQuietHours(night, utc("2026-12-23T23:30:00Z"))).toBe(true);
    expect(inQuietHours(night, utc("2026-12-23T07:59:00Z"))).toBe(true);
    expect(inQuietHours(night, utc("2026-12-23T08:00:00Z"))).toBe(false);
    expect(inQuietHours(night, utc("2026-12-23T22:59:00Z"))).toBe(false);
    expect(inQuietHours(night, utc("2026-12-23T12:00:00Z"))).toBe(false);
  });

  it("uses the stored timezone offset", () => {
    // 15:30 UTC is 23:30 in UTC+8 → quiet; 12:00 UTC is 20:00 → not quiet.
    const beijing = { tzOffsetMinutes: -480 };
    expect(inQuietHours(beijing, utc("2026-12-23T15:30:00Z"))).toBe(true);
    expect(inQuietHours(beijing, utc("2026-12-23T12:00:00Z"))).toBe(false);
  });

  it("can be switched off", () => {
    expect(
      inQuietHours({ quietHoursEnabled: false }, utc("2026-12-23T03:00:00Z")),
    ).toBe(false);
  });

  it("supports custom windows, daytime windows included", () => {
    expect(
      inQuietHours(
        { quietStartHour: 13, quietEndHour: 15, tzOffsetMinutes: 0 },
        utc("2026-12-23T14:00:00Z"),
      ),
    ).toBe(true);
    expect(
      inQuietHours(
        { quietStartHour: 13, quietEndHour: 15, tzOffsetMinutes: 0 },
        utc("2026-12-23T16:00:00Z"),
      ),
    ).toBe(false);
  });

  it("an empty window (start === end) is never quiet", () => {
    expect(
      inQuietHours(
        { quietStartHour: 5, quietEndHour: 5, tzOffsetMinutes: 0 },
        utc("2026-12-23T05:00:00Z"),
      ),
    ).toBe(false);
  });
});

describe("msUntilQuietEnd", () => {
  it("returns 0 outside quiet hours", () => {
    expect(msUntilQuietEnd({ tzOffsetMinutes: 0 }, utc("2026-12-23T12:00:00Z"))).toBe(0);
  });

  it("counts down to the quiet end plus a small margin", () => {
    // 23:30 → 8:00 is 510 minutes; with the 5-minute margin: 515 min.
    expect(msUntilQuietEnd({ tzOffsetMinutes: 0 }, utc("2026-12-23T23:30:00Z"))).toBe(
      515 * 60_000,
    );
    // 07:00 → 8:00 is 60 minutes; + 5 margin.
    expect(msUntilQuietEnd({ tzOffsetMinutes: 0 }, utc("2026-12-23T07:00:00Z"))).toBe(
      65 * 60_000,
    );
  });
});
