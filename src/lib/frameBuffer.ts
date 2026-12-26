export type FrameSample = {
  blob: Blob;
  capturedAt: number;
  sourceId: string;
  /** Perceptual signature for cheap automatic change filtering, not image identity. */
  signature?: string | null;
  /** Exact content identity: tiny text changes must not erase the previous frame. */
  exactKey?: string | null;
};

/** A bounded in-memory screen cache. No persistence, no uploads. */
export class FramePairBuffer {
  private frames: FrameSample[] = [];

  constructor(private readonly capacity = 2) {
    if (capacity < 2) throw new Error("At least two frame slots are needed");
  }

  clear() { this.frames = []; }

  add(sample: FrameSample) {
    const latest = this.frames[this.frames.length - 1];
    if (latest && latest.sourceId !== sample.sourceId) this.clear();
    if (latest && latest.capturedAt >= sample.capturedAt) {
      this.frames = [...this.frames.slice(0, -1), sample];
      return;
    }
    this.frames.push(sample);
    if (this.frames.length > this.capacity) {
      this.frames = this.frames.slice(this.frames.length - this.capacity);
    }
  }

  pair(): { previous: FrameSample | null; current: FrameSample | null; elapsedMs: number } {
    const current = this.frames[this.frames.length - 1] ?? null;
    if (!current) return { previous: null, current: null, elapsedMs: 0 };
    const previous = this.frames[this.frames.length - 2] ?? null;
    const elapsedMs = previous ? Math.max(0, current.capturedAt - previous.capturedAt) : 0;
    // If sampling stalled, an unlabeled old frame is not represented as "-0.5s".
    const recentEnough = previous && elapsedMs <= 2500;
    const sameContent = !previous
      || (previous.exactKey && current.exactKey
        ? previous.exactKey === current.exactKey
        : previous.signature && current.signature
          ? previous.signature === current.signature
          // An unavailable identity is not proof that two images are identical.
          : false);
    return {
      previous: recentEnough && !sameContent ? previous : null,
      current,
      elapsedMs: recentEnough && !sameContent ? elapsedMs : 0,
    };
  }
}

export const FRAME_PAIR_DELAY_MS = 500;

/** Explicitly sample the source when the rolling browser cache is cold. */
export async function readFreshFramePair(
  cache: FramePairBuffer,
  sourceId: string,
  sample: () => Promise<FrameSample>,
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  // A request owns its fresh pair. A stale hot cache or recent auto-look must not
  // silently turn a new visual question into a different, older pair.
  if (cache.pair().current?.sourceId !== sourceId) cache.clear();
  cache.add(await sample());
  await wait(FRAME_PAIR_DELAY_MS);
  cache.add(await sample());
  return cache.pair();
}

const caches = new Map<string, FramePairBuffer>();

/** Authenticated-origin SHA-256; a missing digest never claims two frames are equal. */
export async function frameContentKey(blob: Blob): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}
export function registerFrameSource(sessionId: string, sample: () => Promise<FrameSample>, sourceId: string) {
  sources.set(sessionId, { sample, sourceId });
}

export function unregisterFrameSource(sessionId: string) {
  sources.delete(sessionId);
  clearFrameCache(sessionId);
}

/** Used by explicit questions, not by a periodic automatic conversation. */
export async function readSharedFramePair(sessionId: string) {
  const source = sources.get(sessionId);
  return source ? readFreshFramePair(frameCacheFor(sessionId), source.sourceId, source.sample) : null;
}

const sources = new Map<string, { sample: () => Promise<FrameSample>; sourceId: string }>();

export function frameCacheFor(sessionId: string) {
  let cache = caches.get(sessionId);
  if (!cache) {
    cache = new FramePairBuffer(2);
    caches.set(sessionId, cache);
  }
  return cache;
}
export function clearFrameCache(sessionId: string) {
  caches.get(sessionId)?.clear();
  caches.delete(sessionId);
}
