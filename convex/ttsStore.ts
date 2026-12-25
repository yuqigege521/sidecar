import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

/** Cached synthesized clips, keyed by voice + language + text. */
export const getClip = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("ttsClips")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first(),
});

export const saveClip = internalMutation({
  args: { key: v.string(), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("ttsClips")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    if (existing) {
      await ctx.storage.delete(existing.storageId);
      await ctx.db.patch("ttsClips", existing._id, { storageId: args.storageId });
      return existing._id;
    }
    return await ctx.db.insert("ttsClips", {
      key: args.key,
      storageId: args.storageId,
      createdAt: Date.now(),
    });
  },
});
