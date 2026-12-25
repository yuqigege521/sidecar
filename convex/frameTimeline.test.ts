import { describe, expect, it } from "vitest";
import { frameTimeline } from "./frameTimeline";

describe("frame timeline", () => {
  const now = Date.UTC(2026, 11, 26, 12, 0, 0);
  it("compresses repeated activity and retains at most four phases", () => {
    const frames = [
      { activity: "在写代码", takenAt: now - 12 * 60_000 },
      { activity: "在写代码", takenAt: now - 10 * 60_000 },
      { activity: "在玩《英雄联盟》", takenAt: now - 6 * 60_000 },
      { activity: "在看测试报错", takenAt: now - 3 * 60_000, note: "changed" },
      { activity: "在玩《英雄联盟》", takenAt: now - 60_000 },
    ];
    expect(frameTimeline(frames, now)).toBe([
      "12 分钟前：在写代码",
      "6 分钟前：在玩《英雄联盟》",
      "3 分钟前：在看测试报错（画面切换）",
      "1 分钟前：在玩《英雄联盟》",
    ].join("\n"));
  });

  it("ignores old or unlabeled frames, and uses the newest timestamp per phase", () => {
    expect(frameTimeline([], now)).toBe("");
    expect(frameTimeline([
      { activity: "很早的游戏", takenAt: now - 20 * 60_000 },
      { activity: "刚刚的事", takenAt: now - 20_000 },
      { activity: "", takenAt: now },
    ], now)).toBe("刚刚：刚刚的事");
  });

  it("chronologically orders older frames before recent ones", () => {
    expect(frameTimeline([
      { activity: "新的一步", takenAt: now },
      { activity: "更早的一步", takenAt: now - 300_000 },
    ], now)).toBe("5 分钟前：更早的一步\n刚刚：新的一步");
  });
});
