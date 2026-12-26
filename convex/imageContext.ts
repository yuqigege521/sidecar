import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { adjacentIntervalMs, adjacentSnapshot } from "./framePairs";

/** Load only the pair that this user question explicitly selected, oldest first. */
export async function loadScreenImages(
  ctx: ActionCtx,
  sessionId: Id<"sessions">,
  requestedSnapshotId?: Id<"snapshots">,
): Promise<{ images: string[]; newestId: Id<"snapshots"> | null; intervalMs?: number }> {
  try {
    // A normal text turn must not inherit arbitrary older screen history.
    if (!requestedSnapshotId) return { images: [], newestId: null };
    const current = await ctx.runQuery(internal.snapshots.getSnapshotInternal, {
      snapshotId: requestedSnapshotId,
    });
    if (!current || current.sessionId !== sessionId) {
      return { images: [], newestId: null };
    }
    let linkedPrevious = current.previousSnapshotId
      ? await ctx.runQuery(internal.snapshots.getSnapshotInternal, {
          snapshotId: current.previousSnapshotId,
        })
      : null;
    linkedPrevious = adjacentSnapshot(current, linkedPrevious);
    const fresh: Doc<"snapshots">[] = [
      ...(linkedPrevious ? [linkedPrevious] : []),
      current,
    ];
    const urls: string[] = [];
    let newestId: Id<"snapshots"> | null = null;
    for (const snapshot of fresh) {
      const blob = await ctx.storage.get(snapshot.storageId);
      if (!blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      urls.push(`data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`);
      newestId = snapshot._id;
    }
    return {
      images: urls,
      newestId,
      ...(linkedPrevious ? { intervalMs: adjacentIntervalMs(current, linkedPrevious) } : {}),
    };
  } catch {
    return { images: [], newestId: null };
  }
}
