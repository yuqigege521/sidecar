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
      await ctx.db.delete("snapshots", snapshot._id);
    }
    return old.length;
  },
});

/**
 * Usage events only need to live long enough for the weekly view; anything
 * older than the retention window is deleted in batches.
 */
export const purgeOldUsage = internalMutation({
  args: { retentionDays: v.number() },
  handler: async (ctx, args) => {
    const days = Math.max(7, args.retentionDays);
    const cutoff = Date.now() - days * 86_400_000;
    const old = await ctx.db
      .query("usageEvents")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(200);
    for (const event of old) {
      await ctx.db.delete("usageEvents", event._id);
    }
    return old.length;
  },
});

/**
 * Error-log rows are shown for the last 7 days in the personal center; older
 * rows are deleted in batches.
 */
export const purgeOldErrors = internalMutation({
  args: { retentionDays: v.number() },
  handler: async (ctx, args) => {
    const days = Math.max(7, args.retentionDays);
    const cutoff = Date.now() - days * 86_400_000;
    const old = await ctx.db
      .query("errorEvents")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(200);
    for (const event of old) {
      await ctx.db.delete("errorEvents", event._id);
    }
    return old.length;
  },
});
