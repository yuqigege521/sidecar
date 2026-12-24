import { describe, expect, it } from "vitest";
import {
  averageHash,
  hashDistance,
  isNearDuplicate,
  STUCK_RECHECK_MS,
  stuckRecheckDue,
} from "./frames";

describe("averageHash", () => {
  it("marks pixels brighter than the mean with 1", () => {
    // mean = 60 → 100, 80 are brighter; 20, 40 are darker.
    expect(averageHash([100, 80, 20, 40])).toBe("1100");
  });

  it("is stable for the same input and distinguishes different frames", () => {
    const a = averageHash([1, 2, 3, 10, 20, 30]);
    const b = averageHash([1, 2, 3, 10, 20, 30]);
    const c = averageHash([30, 20, 10, 3, 2, 1]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("empty input gives an empty signature", () => {
    expect(averageHash([])).toBe("");
  });
});

describe("hashDistance", () => {
  it("counts differing bits", () => {
    expect(hashDistance("1010", "1010")).toBe(0);
    expect(hashDistance("1010", "1001")).toBe(2);
  });

  it("treats different lengths or empty strings as completely different", () => {
    expect(hashDistance("1010", "10")).toBe(Number.MAX_SAFE_INTEGER);
    expect(hashDistance("", "1010")).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("isNearDuplicate", () => {
  const base = "1".repeat(100);

  it("identical frames are near-duplicates", () => {
    expect(isNearDuplicate(base, base)).toBe(true);
  });

  it("a few flipped bits still count as the same screen (≤5% by default)", () => {
    const fiveFlipped = "0".repeat(5) + "1".repeat(95);
    const sixFlipped = "0".repeat(6) + "1".repeat(94);
    expect(isNearDuplicate(base, fiveFlipped)).toBe(true);
    expect(isNearDuplicate(base, sixFlipped)).toBe(false);
  });

  it("a very different frame is not a duplicate", () => {
    const other = "0101".repeat(25);
    expect(isNearDuplicate(base, other)).toBe(false);
  });

  it("empty signatures are never duplicates", () => {
    expect(isNearDuplicate("", base)).toBe(false);
    expect(isNearDuplicate(base, "")).toBe(false);
  });
});

describe("stuckRecheckDue", () => {
  it("is false until the same screen has lasted the interval", () => {
    expect(stuckRecheckDue(null, 1_000_000)).toBe(false);
    expect(stuckRecheckDue(1000, 1000 + STUCK_RECHECK_MS - 1)).toBe(false);
    expect(stuckRecheckDue(1000, 1000 + STUCK_RECHECK_MS)).toBe(true);
    expect(stuckRecheckDue(1000, 1000 + STUCK_RECHECK_MS * 2)).toBe(true);
  });

  it("honours a custom interval", () => {
    expect(stuckRecheckDue(0, 5_000, 10_000)).toBe(false);
    expect(stuckRecheckDue(0, 10_000, 10_000)).toBe(true);
  });
});
