import { v } from "convex/values";
import { createThread } from "@convex-dev/agent";
import { components, internal } from "./_generated/api";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import {
  memoryKindValidator,
  personaValidator,
  remarkKindValidator,
} from "./schema";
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
  const threadId: string = await createThread(ctx, components.agent, { title });
  const sessionId: Id<"sessions"> = await ctx.db.insert("sessions", {
    title,
    persona: args.persona,
    status: "live",
    threadId,
    startedAt: Date.now(),
    ...(args.userId ? { userId: args.userId } : {}),
  });
  await ctx.scheduler.runAfter(0, internal.ai.greet, { sessionId });
  return sessionId;
}

/** Start a session: a Convex thread for the agent plus a live session row. */
export const startSession = mutation({
  args: {
    persona: personaValidator,
    title: v.optional(v.string()),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    return await insertSession(ctx, {
      persona: args.persona as Persona,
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
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(5);
    const live = sessions.find((session) => session.status === "live");
    if (live) return live._id as Id<"sessions">;
    return await insertSession(ctx, {
      persona: (args.persona as Persona | undefined) ?? "friend",
      title: args.title,
      userId: args.userId,
    });
  },
});

/** End a session and kick off the closing scorecard. */
export const endSession = mutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error("找不到这场会话");
    if (session.status === "ended") return;
    await ctx.db.patch(args.sessionId, {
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
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

/** Save the screenshot row, then let the agent react in the background. */
export const recordSnapshot = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("snapshots", {
      sessionId: args.sessionId,
      storageId: args.storageId,
      takenAt: Date.now(),
      note: args.note,
    });
  },
});

export const getSessionInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => await ctx.db.get(args.sessionId),
});

export const getSnapshotInternal = internalQuery({
  args: { snapshotId: v.id("snapshots") },
  handler: async (ctx, args) => await ctx.db.get(args.snapshotId),
});

/** Most recent snapshots (newest first) for building screen context. */
export const recentSnapshotsInternal = internalQuery({
  args: { sessionId: v.id("sessions"), limit: v.number() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(Math.max(1, Math.min(args.limit, 6))),
});

export const listRemarksInternal = internalQuery({
  args: { sessionId: v.id("sessions"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const all = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(Math.max(1, Math.min(args.limit ?? 200, 200)));
    return all.reverse();
  },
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

/**
 * Public action: the client uploaded a screenshot; store it and schedule the
 * agent's spoken remark. Returns the snapshot id immediately.
 */
export const look = action({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Id<"snapshots">> => {
    const session = await ctx.runQuery(internal.sidecar.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    if (session.status !== "live") throw new Error("这场已经结束了");
    const snapshotId: Id<"snapshots"> = await ctx.runMutation(
      internal.sidecar.recordSnapshot,
      {
        sessionId: args.sessionId,
        storageId: args.storageId,
        note: args.note,
      },
    );
    await ctx.scheduler.runAfter(0, internal.ai.reactToSnapshot, {
      sessionId: args.sessionId,
      snapshotId,
    });
    return snapshotId;
  },
});

/** Record what the user said and schedule the agent's reply. */
export const ask = action({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
    spoken: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<void> => {
    const session = await ctx.runQuery(internal.sidecar.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    if (session.status !== "live") throw new Error("这场已经结束了");
    const text = args.text.trim();
    if (!text) throw new Error("没有听到内容");
    await ctx.runMutation(internal.sidecar.addUserRemark, {
      sessionId: args.sessionId,
      text,
    });
    await ctx.scheduler.runAfter(0, internal.ai.replyToUser, {
      sessionId: args.sessionId,
      text,
      spoken: args.spoken,
    });
  },
});

export const addUserRemark = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("remarks", {
      sessionId: args.sessionId,
      role: "user",
      kind: "user",
      text: args.text,
      createdAt: Date.now(),
    });
  },
});

/** Insert what the agent said (greeting, remark, reply, proactive or summary). */
export const addAgentRemark = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    kind: remarkKindValidator,
    text: v.string(),
    snapshotId: v.optional(v.id("snapshots")),
    score: v.optional(v.number()),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("remarks", {
      sessionId: args.sessionId,
      role: "agent",
      kind: args.kind,
      text: args.text,
      snapshotId: args.snapshotId,
      score: args.score,
      tags: args.tags,
      createdAt: Date.now(),
    });
  },
});

/** Save extracted memories, skipping ones already stored word for word. */
export const saveMemories = internalMutation({
  args: {
    userId: v.id("users"),
    items: v.array(
      v.object({ text: v.string(), kind: memoryKindValidator }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(100);
    const known = new Set(existing.map((item) => item.text));
    const inserted: string[] = [];
    for (const item of args.items) {
      const text = item.text.trim().slice(0, 200);
      if (!text || known.has(text)) continue;
      known.add(text);
      await ctx.db.insert("memories", {
        userId: args.userId,
        text,
        kind: item.kind,
        source: "chat",
        createdAt: Date.now(),
      });
      inserted.push(text);
    }
    return inserted;
  },
});

export const listMemoriesInternal = internalQuery({
  args: { userId: v.id("users"), limit: v.optional(v.number()) },
  handler: async (ctx, args) =>
    await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(Math.max(1, Math.min(args.limit ?? 20, 60))),
});

/** The memories the app keeps about a user, newest first (for the UI). */
export const listMemories = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) =>
    await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(60),
});

export const deleteMemory = mutation({
  args: { memoryId: v.id("memories") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.memoryId);
  },
});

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
  handler: async (ctx, args) => await ctx.db.get(args.topicId),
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
    await ctx.db.patch(args.topicId, { status: args.status });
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

/** Delete a session and everything it stored (screenshots, remarks, files). */
export const deleteSession = mutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const remarks = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .take(500);
    for (const remark of remarks) await ctx.db.delete(remark._id);
    const snapshots = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .take(500);
    for (const snapshot of snapshots) {
      await ctx.storage.delete(snapshot.storageId);
      await ctx.db.delete(snapshot._id);
    }
    await ctx.db.delete(args.sessionId);
    return null;
  },
});

/** Recent sessions (optionally only one user's), newest first. */
export const listSessions = query({
  args: { userId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    if (args.userId) {
      return await ctx.db
        .query("sessions")
        .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
        .order("desc")
        .take(20);
    }
    return await ctx.db
      .query("sessions")
      .withIndex("by_startedAt")
      .order("desc")
      .take(20);
  },
});

export const getSession = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => await ctx.db.get(args.sessionId),
});

/** Realtime list of remarks for a session (drains into the UI as they land). */
export const listRemarks = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("asc")
      .take(200);
  },
});

/** Latest snapshots with public URLs so the UI can show what was looked at. */
export const listSnapshots = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const snapshots = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(12);
    return await Promise.all(
      snapshots.map(async (snapshot) => ({
        ...snapshot,
        url: await ctx.storage.getUrl(snapshot.storageId),
      })),
    );
  },
});

/** Full-text search of what was said in a session. */
export const findRemarks = query({
  args: { sessionId: v.id("sessions"), term: v.string() },
  handler: async (ctx, args) => {
    const term = args.term.trim();
    if (!term) return [];
    return await ctx.db
      .query("remarks")
      .withSearchIndex("search_text", (q) =>
        q.search("text", term).eq("sessionId", args.sessionId),
      )
      .take(30);
  },
});
