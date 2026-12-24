// Perceptual signature for screenshots, so the auto cadence can skip frames
// that look the same as the last one it sent (nothing changed → nothing to
// look at, no upload, no model call).

/**
 * Average hash: a bit per sampled pixel telling whether it is brighter than
 * the frame's mean brightness. Same screen → same bits.
 */
export function averageHash(gray: ArrayLike<number>): string {
  const values = Array.from(gray);
  if (values.length === 0) return "";
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / values.length;
  let bits = "";
  for (const value of values) bits += value >= mean ? "1" : "0";
  return bits;
}

/** Number of differing bits; a length mismatch counts as completely different. */
export function hashDistance(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return Number.MAX_SAFE_INTEGER;
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) distance++;
  }
  return distance;
}

/** True when two signatures differ in at most `maxRatio` of their bits. */
export function isNearDuplicate(a: string, b: string, maxRatio = 0.05): boolean {
  if (!a || !b) return false;
  const allowed = Math.floor(a.length * maxRatio);
  return hashDistance(a, b) <= allowed;
}

const SAMPLE_W = 16;
const SAMPLE_H = 9;

/**
 * Downscale a screenshot blob to a tiny grayscale grid and hash it. Returns
 * null when the browser can't decode it (the caller then just sends the frame).
 */
export async function frameSignature(blob: Blob): Promise<string | null> {
  try {
    if (
      typeof createImageBitmap !== "function" ||
      typeof document === "undefined"
    ) {
      return null;
    }
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, SAMPLE_W, SAMPLE_H);
    if (typeof bitmap.close === "function") bitmap.close();
    const data = context.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    const gray: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      gray.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }
    return averageHash(gray);
  } catch {
    return null;
  }
}

/** After this long of an unchanged screen, send one frame anyway (stuck check). */
export const STUCK_RECHECK_MS = 120_000;

/**
 * True once the same screen has persisted for `intervalMs` — the cadence has
 * been skipping identical frames, so this is the moment to look once more
 * (the model is told it's a stuck screen and asked for a hint or a skip).
 */
export function stuckRecheckDue(
  sameSince: number | null,
  now: number,
  intervalMs: number = STUCK_RECHECK_MS,
): boolean {
  return sameSince !== null && now - sameSince >= intervalMs;
}

/** Shortest gap between two change-triggered captures (don't spam on motion). */
export const CHANGE_MIN_GAP_MS = 4_000;
/** Share of hash bits that must differ for the screen to count as "changed". */
export const CHANGE_THRESHOLD = 0.22;

/**
 * Change-triggered capture: when the screen changed noticeably since the last
 * frame that was sent (and enough time has passed), look right away instead
 * of waiting for the cadence tick. A quiet screen is never sent twice.
 */
export function changeTriggered(
  lastSig: string | null,
  curSig: string | null,
  sinceLastSendMs: number,
  opts: { minGapMs?: number; threshold?: number } = {},
): boolean {
  if (!lastSig || !curSig) return false;
  if (lastSig.length !== curSig.length) return false;
  if (sinceLastSendMs < (opts.minGapMs ?? CHANGE_MIN_GAP_MS)) return false;
  const distance = hashDistance(lastSig, curSig);
  return distance / curSig.length > (opts.threshold ?? CHANGE_THRESHOLD);
}

/**
 * Cheap 16×9 grayscale signature of the current video frame, without encoding
 * or uploading anything — the change watcher peeks every couple of seconds.
 */
export function peekVideoSignature(video: HTMLVideoElement): string | null {
  try {
    if (!video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
    const data = context.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    const gray: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      gray.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }
    return averageHash(gray);
  } catch {
    return null;
  }
}
