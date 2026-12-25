// Follow-up topics the agent wants to bring up later (created from a reply's
// followUp, delivered by proactive.deliverTopic).

import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
} from "./_generated/server";

/** Store a follow-up topic the agent will bring up when the user is quiet. */
export const createTopic = internalMutation({
  args: {
    userId: v.id("users"),
    title: v.string(),
    seed: v.string(),
    sourceUrl: v.optional(v.string()),
    sourceTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("topics", {
      userId: args.userId,
      title: args.title.slice(0, 120),
      seed: args.seed.slice(0, 400),
      sourceUrl: args.sourceUrl,
      sourceTitle: args.sourceTitle,
      status: "pending",
      createdAt: Date.now(),
    });
  },
});

export const getTopicInternal = internalQuery({
  args: { topicId: v.id("topics") },
  handler: async (ctx, args) => await ctx.db.get("topics", args.topicId),
});

export const setTopicStatus = internalMutation({
  args: {
    topicId: v.id("topics"),
    status: v.union(
      v.literal("pending"),
      v.literal("used"),
      v.literal("dismissed"),
    ),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch("topics", args.topicId, { status: args.status });
  },
});

/** Pending topics of a user, newest first. */
export const listPendingTopicsInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) =>
    await ctx.db
      .query("topics")
      .withIndex("by_user_status", (q) =>
        q.eq("userId", args.userId).eq("status", "pending"),
      )
      .order("desc")
      .take(10),
});
