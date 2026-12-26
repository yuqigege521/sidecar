import { describe, expect, it, vi, afterEach } from "vitest";
import { FramePairBuffer, readFreshFramePair } from "./frameBuffer";

afterEach(() => vi.restoreAllMocks());

describe("fresh frame pair", () => {
  it("takes a current frame and one 500 ms earlier when the cache is cold", async () => {
    const cache = new FramePairBuffer();
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let count = 0;
    const pair = await readFreshFramePair(cache, "screen", async () => ({
      blob: new Blob([`frame-${count++}`]), capturedAt: now, sourceId: "screen",
    }), async (ms) => { now += ms; });
    expect((pair.current?.capturedAt ?? 0) - (pair.previous?.capturedAt ?? 0)).toBe(500);
    expect(pair.previous?.blob).not.toBeNull();
    expect(await pair.previous?.blob.text()).toBe("frame-0");
    expect(await pair.current?.blob.text()).toBe("frame-1");
  });

  it("a second request takes a fresh pair rather than borrowing the previous one", async () => {
    const cache = new FramePairBuffer();
    let now = 100;
    let count = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const sample = async () => ({
      blob: new Blob([`fresh-${count++}`]), capturedAt: now, sourceId: "screen",
    });
    const wait = async (ms: number) => { now += ms; };
    const first = await readFreshFramePair(cache, "screen", sample, wait);
    const second = await readFreshFramePair(cache, "screen", sample, wait);
    expect(await first.previous?.blob.text()).toBe("fresh-0");
    expect(await first.current?.blob.text()).toBe("fresh-1");
    expect(await second.previous?.blob.text()).toBe("fresh-2");
    expect(await second.current?.blob.text()).toBe("fresh-3");
    expect(second.elapsedMs).toBe(500);
  });

  it("retries a cold source after its bounded cache was cleared", async () => {
    const cache = new FramePairBuffer();
    const pair = await readFreshFramePair(cache, "new", async () => ({
      blob: new Blob(["frame"]), capturedAt: Date.now(), sourceId: "new", signature: "new",
    }), async () => {});
    expect(pair.current?.sourceId).toBe("new");
  });
});
