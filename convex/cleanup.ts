import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * Screenshots are kept only for a limited time: anything older than the
 * retention window loses its file and its row. Remarks keep their
 * `snapshotId`; the UI already tolerates a missing snapshot (no thumbnail).
 */
export const purgeOldSnapshots = internalMutation({
  args: { retentionHours: v.number() },
  handler: async (ctx, args) => {
    const hours = Math.max(1, args.retentionHours);
    const cutoff = Date.now() - hours * 3_600_000;
    const old = await ctx.db
      .query("snapshots")
      .withIndex("by_takenAt", (q) => q.lt("takenAt", cutoff))
      .take(100);
    for (const snapshot of old) {
      try {
        await ctx.storage.delete(snapshot.storageId);
      } catch {
        // already gone
      }
      await ctx.db.delete(snapshot._id);
    }
    return old.length;
  },
});
