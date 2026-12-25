import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { assertCanAccessUser, canAccessUser } from "./authz";
import { callerKey, rateLimit } from "./rates";

const MAX_MESSAGE = 500;

function clean(value: string | undefined, max: number): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * A client-reported error (uncaught page error / unhandled promise
 * rejection). Rate-limited per caller; the message is truncated. `userId` is
 * optional (errors before sign-in have none) and is only kept when the caller
 * may act on that user.
 */
export const reportClient = mutation({
  args: {
    message: v.string(),
    where: v.optional(v.string()),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const message = clean(args.message, MAX_MESSAGE);
    if (!message) return;
    let userId: typeof args.userId = undefined;
    if (args.userId) {
      const user = await ctx.db.get("users", args.userId);
      if (user && (await canAccessUser(ctx, user))) userId = args.userId;
    }
    await rateLimit(ctx, "errorReports", userId ?? (await callerKey(ctx)));
    await ctx.db.insert("errorEvents", {
      ...(userId ? { userId } : {}),
      source: "client",
      where: clean(args.where, 120) || "client",
      message,
      at: Date.now(),
    });
  },
});

/** Server-side failures (failed LLM calls etc.), written by the actions. */
export const recordServerError = internalMutation({
  args: {
    userId: v.optional(v.id("users")),
    sessionId: v.optional(v.id("sessions")),
    where: v.string(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("errorEvents", {
      ...(args.userId ? { userId: args.userId } : {}),
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      source: "server",
      where: clean(args.where, 120) || "server",
      message: clean(args.message, MAX_MESSAGE) || "(empty)",
      at: Date.now(),
    });
  },
});

const RECENT_MS = 7 * 86_400_000;

/** The user's own recent errors (last 7 days, newest first, max 10). */
export const recent = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const now = Date.now();
    return await ctx.db
      .query("errorEvents")
      .withIndex("by_user_at", (q) =>
        q.eq("userId", args.userId).gte("at", now - RECENT_MS),
      )
      .order("desc")
      .take(10);
  },
});
