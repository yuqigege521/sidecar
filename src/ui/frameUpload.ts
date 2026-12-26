import type { Id } from "../../convex/_generated/dataModel";
import { uploadBlob } from "./commonUtils";

export type UploadedFramePair = {
  storageId: Id<"_storage">;
  capturedAt: number;
  previousStorageId?: Id<"_storage">;
  previousCapturedAt?: number;
};

/** Upload both frames, or discard every completed upload from this attempt. */
export async function uploadFramePair(
  pair: {
    current: { blob: Blob; capturedAt: number; exactKey?: string | null; signature?: string | null } | null;
    previous: { blob: Blob; capturedAt: number; exactKey?: string | null; signature?: string | null } | null;
    elapsedMs?: number;
  },
  generateUploadUrl: () => Promise<string>,
  discard: (ids: Id<"_storage">[]) => Promise<void>,
): Promise<UploadedFramePair> {
  if (!pair.current) throw new Error("No usable screen frame");
  const samples = pair.previous ? [pair.previous, pair.current] : [pair.current];
  const settled = await Promise.allSettled(samples.map((sample) => uploadBlob(generateUploadUrl, sample.blob)));
  const ids = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  const failed = settled.find<PromiseRejectedResult>((result) => result.status === "rejected");
  if (failed) {
    await discard(ids);
    throw failed.reason;
  }
  const current = settled[settled.length - 1] as PromiseFulfilledResult<Id<"_storage">>;
  const previous = samples.length === 2 ? settled[0] as PromiseFulfilledResult<Id<"_storage">> : null;
  return {
    storageId: current.value,
    capturedAt: pair.current.capturedAt,
    ...(previous && pair.previous ? { previousStorageId: previous.value, previousCapturedAt: pair.previous.capturedAt } : {}),
  };
}
