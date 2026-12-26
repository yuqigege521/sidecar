// Conversations: lifecycle, settings (persona / title), deletion of a session and
// of a user's whole data, and the session lists the UI reads.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import {
  personaValidator,
} from "./schema";
import { assertCanAccessSession, assertCanAccessUser } from "./authz";
import { enqueueAndSchedule } from "./cleanupTasks";
import { callerKey, rateLimit } from "./rates";
import type { Id } from "./_generated/dataModel";

const DEFAULT_TITLES = {
  friend: "和老友的聊天",
  roast: "开喷时刻",
  commentator: "解说台",
  coach: "训练场",
} as const;

type Persona = "friend" | "roast" | "commentator" | "coach";

async function insertSession(
  ctx: MutationCtx,
  args: {
    persona: Persona;
    title?: string;
    userId?: Id<"users">;
  },
) {
  const title = args.title?.trim() || DEFAULT_TITLES[args.persona];
  const sessionId: Id<"sessions"> = await ctx.db.insert("sessions", {
    title,
    persona: args.persona,
    status: "live",
    startedAt: Date.now(),
    ...(args.userId ? { userId: args.userId } : {}),
  });
  await ctx.scheduler.runAfter(0, internal.ai.greet, { sessionId });
  return sessionId;
}

/** Start a session: a live session row for a new conversation. */
export const startSession = mutation({
  args: {
    persona: personaValidator,
    title: v.optional(v.string()),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    if (args.userId) await assertCanAccessUser(ctx, args.userId);
    await rateLimit(ctx, "sessions", args.userId ?? "anon");
    return await insertSession(ctx, {
      persona: args.persona,
      title: args.title,
      userId: args.userId,
    });
  },
});

/**
 * Get the user into a conversation: return their latest live session, or
 * open a new one. Keeps one long-lived chat per user instead of many arenas.
 */
export const ensureSession = mutation({
  args: {
    userId: v.id("users"),
    persona: v.optional(personaValidator),
    title: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(5);
    const live = sessions.find((session) => session.status === "live");
    if (live) {
      // A live conversation is reused, but the persona / title picked on the
      // landing page should still take effect on it.
      const persona = args.persona;
      const title = args.title?.trim();
      const patch: { persona?: Persona; title?: string } = {};
      if (persona && persona !== live.persona) patch.persona = persona;
      if (title && title !== live.title) patch.title = title;
      if (Object.keys(patch).length > 0) await ctx.db.patch("sessions", live._id, patch);
      return live._id;
    }
    // Only opening a brand-new conversation counts against the limit.
    await rateLimit(ctx, "sessions", args.userId);
    return await insertSession(ctx, {
      persona: (args.persona) ?? "friend",
      title: args.title,
      userId: args.userId,
    });
  },
});

/** End a session and kick off the closing scorecard. */
export const endSession = mutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) throw new Error("找不到这场会话");
    if (session.status === "ended") return;
    await ctx.db.patch("sessions", args.sessionId, {
      status: "ended",
      endedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.ai.summarizeSession, {
      sessionId: args.sessionId,
    });
  },
});

/** Upload URL for a screenshot or a voice clip (Convex file storage). */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await rateLimit(ctx, "uploads", await callerKey(ctx));
    await rateLimit(ctx, "uploadsGlobal");
    return await ctx.storage.generateUploadUrl();
  },
});

export const getSessionInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => await ctx.db.get("sessions", args.sessionId),
});

/** Latest live session of a user, if any. */
export const getLatestLiveSessionInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(6);
    return sessions.find((session) => session.status === "live") ?? null;
  },
});

/** Change the persona of a live conversation (the friend can change its mood). */
export const setPersona = mutation({
  args: { sessionId: v.id("sessions"), persona: personaValidator },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) throw new Error("找不到这场会话");
    if (session.status !== "live") throw new Error("这场已经结束了");
    if (session.persona === args.persona) return;
    await ctx.db.patch("sessions", args.sessionId, { persona: args.persona });
  },
});

/** “改标题”：rename a conversation. */
export const renameSession = mutation({
  args: { sessionId: v.id("sessions"), title: v.string() },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) throw new Error("找不到这场会话");
    const title = args.title.trim().slice(0, 40);
    if (!title) throw new Error("标题不能为空");
    if (title === session.title) return;
    await ctx.db.patch("sessions", args.sessionId, { title });
  },
});

/** Delete a session and everything it stored (screenshots, remarks, files). */
export const deleteSession = mutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session?.userId) throw new Error("请先登录");
    // Remove the pointer immediately so no late action starts a new reply.
    // The durable cleanup job removes every remark and screenshot batch by batch.
    await ctx.db.delete("sessions", args.sessionId);
    const jobId = await enqueueAndSchedule(ctx, {
      userId: session.userId,
      kind: "session",
      sessionId: args.sessionId,
    });
    return jobId;
  },
});

/** Queue deletion of everything this user owns, in resumable bounded batches. */
export const clearMyData = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ jobId: Id<"cleanupJobs"> }> => {
    await assertCanAccessUser(ctx, args.userId);
    const jobId = await enqueueAndSchedule(ctx, {
      userId: args.userId,
      kind: "account",
    });
    return { jobId };
  },
});

/** Recent sessions of one user, newest first. */
export const listSessions = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    return await ctx.db
      .query("sessions")
      .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(20);
  },
});

export const getSession = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => await assertCanAccessSession(ctx, args.sessionId),
});

/** Remove only uncommitted frame uploads, within the caller's own session. */
export const discardUploads = mutation({
  args: { sessionId: v.id("sessions"), storageIds: v.array(v.id("_storage")) },
  handler: async (ctx, args) => {
    await assertCanAccessSession(ctx, args.sessionId);
    for (const storageId of args.storageIds.slice(0, 2)) {
      try { await ctx.storage.delete(storageId); } catch { /* idempotent cleanup */ }
    }
  },
});
