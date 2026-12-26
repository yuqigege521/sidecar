import type { Id } from "./_generated/dataModel";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ get: vi.fn() }));
const runQuery = vi.hoisted(() => vi.fn());
vi.mock("./_generated/server", () => ({ internalAction: () => ({}) }));

/** Actual image-context selection, with only the storage/query boundary stubbed. */
describe("current question's image context", () => {
  beforeEach(() => vi.resetAllMocks());

  it("does not attach a history of pictures to an ordinary text question", async () => {
    const { loadScreenImages } = await import("./imageContext");
    const result = await loadScreenImages(
      { runQuery, storage } as never,
      "s1" as Id<"sessions">,
    );
    expect(result).toEqual({ images: [], newestId: null });
    expect(runQuery).not.toHaveBeenCalled();
  });

  it("loads the explicitly selected pair oldest first", async () => {
    const current = {
      _id: "current", sessionId: "s1", storageId: "new-file",
      takenAt: 2_000, previousSnapshotId: "previous", displayId: "monitor",
    };
    const previous = {
      _id: "previous", sessionId: "s1", storageId: "old-file", takenAt: 1_500,
      displayId: "monitor",
    };
    runQuery.mockResolvedValueOnce(current).mockResolvedValueOnce(previous);
    storage.get.mockImplementation(async (id) =>
      new Blob([id === "old-file" ? "before" : "now"], { type: "image/jpeg" }));
    const { loadScreenImages } = await import("./imageContext");
    const result = await loadScreenImages(
      { runQuery, storage } as never,
      "s1" as Id<"sessions">,
      "current" as Id<"snapshots">,
    );
    expect(result.intervalMs).toBe(500);
    expect(result.newestId).toBe("current");
    expect(result.images).toHaveLength(2);
    expect(Buffer.from(result.images[0].split(",")[1], "base64").toString()).toBe("before");
    expect(Buffer.from(result.images[1].split(",")[1], "base64").toString()).toBe("now");
  });

  it("never labels a text-only turn as an explicit screenshot request", async () => {
    const { userTurnImageContext } = await import("./imageContext");
    const text = userTurnImageContext({ imageCount: 0, visualRequested: false });
    expect(text).toContain("没有附屏幕截图");
    expect(text).toContain("正常回应用户当前说的话");
    expect(text).not.toContain("这是用户本次明确要求读取的当前屏幕截图");
  });

  it("honestly distinguishes an unavailable requested image from a real pair", async () => {
    const { userTurnImageContext } = await import("./imageContext");
    expect(userTurnImageContext({ imageCount: 0, visualRequested: true }))
      .toContain("没有可读取的屏幕截图");
    expect(userTurnImageContext({ imageCount: 1, visualRequested: true }))
      .toContain("本次附上");
    expect(userTurnImageContext({ imageCount: 2, intervalMs: 501, visualRequested: true }))
      .toContain("第一张比第二张早 501 毫秒");
  });

  it("includes older screen descriptions only for a real visual turn", async () => {
    const { currentScreenBackground } = await import("./imageContext");
    const payload = { activity: "正在玩一个示例游戏", scene: "刚刚：示例画面" };
    expect(currentScreenBackground({ ...payload, visualIntent: false, imageCount: 0 })).toBe("");
    expect(currentScreenBackground({ ...payload, visualIntent: true, imageCount: 0 })).toBe("");
    expect(currentScreenBackground({ ...payload, visualIntent: true, imageCount: 1 }))
      .toContain("示例游戏");
    expect(currentScreenBackground({ ...payload, visualIntent: true, imageCount: 2 }))
      .toContain("早前画面");
  });
});
