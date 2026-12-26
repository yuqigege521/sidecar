import { expect, it } from "vitest";
import { FramePairBuffer, frameCacheFor, clearFrameCache } from "./frameBuffer";

function frame(capturedAt: number, signature = "same", sourceId = "main", content = "fixture") {
  return { blob: new Blob([content]), capturedAt, sourceId, signature, exactKey: content };
}

it("keeps a bounded latest pair with its real timestamp interval", () => {
  const buffer = new FramePairBuffer();
  buffer.add(frame(0, "0", "main", "frame-0"));
  buffer.add(frame(500, "1", "main", "frame-1"));
  buffer.add(frame(1000, "2", "main", "frame-2"));
  buffer.add(frame(1500, "3", "main", "frame-3"));
  const pair = buffer.pair();
  expect(pair.previous?.capturedAt).toBe(1000);
  expect(pair.current?.capturedAt).toBe(1500);
  expect(pair.elapsedMs).toBe(500);
});

it("clears the previous display and replaces out-of-order arrivals", () => {
  const buffer = new FramePairBuffer();
  buffer.add(frame(1000, "a", "primary"));
  buffer.add(frame(1500, "b", "secondary"));
  expect(buffer.pair().previous).toBeNull();
  buffer.add(frame(1000, "c", "secondary"));
  expect(buffer.pair().current?.capturedAt).toBe(1000);
});

it("drops duplicate and stale previous frames instead of claiming video context", () => {
  const duplicate = new FramePairBuffer();
  duplicate.add(frame(1000, "same"));
  duplicate.add(frame(1500, "same"));
  expect(duplicate.pair().previous).toBeNull();
  const textEdited = new FramePairBuffer();
  textEdited.add(frame(1000, "same", "main", "press escape"));
  textEdited.add(frame(1500, "same", "main", "press escape, then enter"));
  expect(textEdited.pair().previous).not.toBeNull();
  const unknown = new FramePairBuffer();
  unknown.add({ blob: new Blob(["before"]), capturedAt: 1000, sourceId: "main" });
  unknown.add({ blob: new Blob(["current"]), capturedAt: 1500, sourceId: "main" });
  expect(unknown.pair().previous).not.toBeNull();
  const stale = new FramePairBuffer();
  stale.add(frame(1000, "old"));
  stale.add(frame(5000, "new"));
  expect(stale.pair().previous).toBeNull();
});

it("does not share image buffers between conversations", () => {
  const other = frameCacheFor("other");
  other.add(frame(1000));
  expect(frameCacheFor("new").pair().current).toBeNull();
  clearFrameCache("other");
  expect(other.pair().current).toBeNull();
});
