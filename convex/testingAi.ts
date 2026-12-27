import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { loadScreenImages } from "./imageContext";

/** A typed, deterministic stand-in for the scheduled reply. No LLM is called. */
export const replyToUser = internalAction({
  args: {
    sessionId: v.id("sessions"), text: v.string(), spoken: v.optional(v.boolean()),
    snapshotId: v.optional(v.id("snapshots")), recordUser: v.optional(v.boolean()),
    userMessageId: v.optional(v.id("remarks")),
  },
  handler: async (ctx, args) => {
    if (args.recordUser === true) {
      await ctx.runMutation(internal.users.markUserMessage, {
        sessionId: args.sessionId, text: args.text,
      });
    }
    const screen = await loadScreenImages(ctx, args.sessionId, args.snapshotId);
    if (args.snapshotId && screen.images.length < 1) {
      throw new Error("Expected the request-scoped image to be available before replying");
    }
    await ctx.runMutation(internal.remarks.addAgentRemark, {
      sessionId: args.sessionId,
      kind: "reply",
      text: `test boundary received ${screen.images.length} image(s)`,
      tags: ["test"],
    });
    return { imageCount: screen.images.length, intervalMs: screen.intervalMs ?? null };
  },
});

/** Test-only boundary: lets admission tests schedule the real AI route without an LLM. */
export const reactToSnapshot = internalAction({
  args: { sessionId: v.id("sessions"), snapshotId: v.id("snapshots"), auto: v.optional(v.boolean()) },
  handler: async () => undefined,
});
