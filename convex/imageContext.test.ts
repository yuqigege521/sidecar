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
});
