import { describe, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";

vi.mock("./commonUtils", () => ({ uploadBlob: vi.fn() }));
import { uploadBlob } from "./commonUtils";
import { uploadFramePair } from "./frameUpload";

const id = (name: string) => name as Id<"_storage">;
const blob = new Blob(["image"]);
const pair = { previous: { blob, capturedAt: 1000 }, current: { blob, capturedAt: 1500 } };

describe("paired uploads", () => {
  it("uploads both and keeps their original captured times", async () => {
    vi.mocked(uploadBlob).mockResolvedValueOnce(id("before")).mockResolvedValueOnce(id("now"));
    const result = await uploadFramePair(pair, async () => "url", vi.fn());
    expect(result).toEqual({ previousStorageId: "before", previousCapturedAt: 1000, storageId: "now", capturedAt: 1500 });
    expect(uploadBlob).toHaveBeenCalledTimes(2);
  });

  it("cleans the successful sibling if either upload fails", async () => {
    vi.mocked(uploadBlob).mockResolvedValueOnce(id("orphan")).mockRejectedValueOnce(new Error("network"));
    const discard = vi.fn().mockResolvedValue(undefined);
    await expect(uploadFramePair(pair, async () => "url", discard)).rejects.toThrow("network");
    expect(discard).toHaveBeenCalledWith(["orphan"]);
  });

  it("does not invent a pair when no frame is available", async () => {
    await expect(uploadFramePair({ previous: null, current: null }, async () => "url", vi.fn())).rejects.toThrow("No usable screen frame");
  });
});
