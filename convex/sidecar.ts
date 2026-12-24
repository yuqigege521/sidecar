import { v } from "convex/values";
import { createThread } from "@convex-dev/agent";
import { components, internal } from "./_generated/api";
import {
  action,
  internalAction,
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
import {
  assertCanAccessSession,
  assertCanAccessSessionFromAction,
  assertCanAccessUser,
} from "./authz";
import { callerKey, rateLimit } from "./rates";
import { LOOK_BUDGET_PER_HOUR, LOOK_BUDGET_USD_PER_HOUR } from "./lookBudget";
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
    if (args.userId) await assertCanAccessUser(ctx, args.userId);
    await rateLimit(ctx, "sessions", args.userId ?? "anon");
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
      const persona = args.persona as Persona | undefined;
      const title = args.title?.trim();
      const patch: { persona?: Persona; title?: string } = {};
      if (persona && persona !== live.persona) patch.persona = persona;
      if (title && title !== live.title) patch.title = title;
      if (Object.keys(patch).length > 0) await ctx.db.patch(live._id, patch);
      return live._id as Id<"sessions">;
    }
    // Only opening a brand-new conversation counts against the limit.
    await rateLimit(ctx, "sessions", args.userId);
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
    const session = await assertCanAccessSession(ctx, args.sessionId);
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
  handler: async (ctx) => {
    await rateLimit(ctx, "uploads", await callerKey(ctx));
    await rateLimit(ctx, "uploadsGlobal");
    return await ctx.storage.generateUploadUrl();
  },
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

/** Attach what the model recognized the user doing on this screenshot. */
export const setSnapshotActivity = internalMutation({
  args: { snapshotId: v.id("snapshots"), activity: v.string() },
  handler: async (ctx, args) => {
    const snapshot = await ctx.db.get(args.snapshotId);
    if (!snapshot) return;
    await ctx.db.patch(args.snapshotId, { activity: args.activity.slice(0, 40) });
  },
});

/** The most recent recognized activity in a session (fresh within 20 minutes). */
export const latestActivityInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const recent = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(8);
    const now = Date.now();
    const hit = recent.find(
      (snapshot) => snapshot.activity && now - snapshot.takenAt < 20 * 60 * 1000,
    );
    return hit?.activity ?? null;
  },
});

/** Latest screen activity with when it was seen (for idle game chat). */
export const latestActivityInfoInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const recent = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(8);
    const now = Date.now();
    const hit = recent.find(
      (snapshot) => snapshot.activity && now - snapshot.takenAt < 20 * 60 * 1000,
    );
    return hit?.activity
      ? { activity: hit.activity, takenAt: hit.takenAt }
      : null;
  },
});

/** When the agent last said something in a session (null if never). */
export const lastAgentRemarkAtInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const recent = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(16);
    const hit = recent.find(
      (remark) => remark.role === "agent" && !remark.text.startsWith("⚠️"),
    );
    return hit ? hit.createdAt : null;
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

/** Id of the newest snapshot of a session (null when there is none). */
export const latestSnapshotIdInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const latest = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .first();
    return latest?._id ?? null;
  },
});

/** When the user last sent a message (null if they never have). */
export const lastUserRemarkAtInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const recent = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(24);
    const mine = recent.find((remark) => remark.role === "user");
    return mine ? mine.createdAt : null;
  },
});

/**
 * “让它重说一遍”：drop what the agent said after the last user message and
 * answer that message again (new reply replaces the old one in the feed).
 */
export const regenerateLastReply = mutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) throw new Error("找不到这场会话");
    if (session.status !== "live") throw new Error("这场已经结束了");
    // Descending scan: everything before the last user message in this list
    // came after it (comparing timestamps alone breaks when several rows land
    // in the same millisecond).
    const recent = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(24);
    const userIndex = recent.findIndex((remark) => remark.role === "user");
    if (userIndex < 0) throw new Error("还没有可以重答的话");
    const lastUser = recent[userIndex];
    const trailing = recent
      .slice(0, userIndex)
      .filter((remark) => remark.role === "agent");
    for (const remark of trailing) await ctx.db.delete(remark._id);
    await ctx.scheduler.runAfter(0, internal.ai.replyToUser, {
      sessionId: args.sessionId,
      text: lastUser.text,
    });
    return { text: lastUser.text, removed: trailing.length };
  },
});

export const looksInLastHourInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const recent = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(LOOK_BUDGET_PER_HOUR + 1);
    return recent.filter((snapshot) => snapshot.takenAt > hourAgo).length;
  },
});

/**
 * Public action: the client uploaded a screenshot; store it and schedule the
 * agent's spoken remark. Returns the snapshot id (null when the hourly look
 * budget is spent) immediately.
 */
export const look = action({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    note: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ snapshotId: Id<"snapshots"> | null; overBudget: boolean }> => {
    const session = await ctx.runQuery(internal.sidecar.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    await assertCanAccessSessionFromAction(ctx, session);
    if (session.status !== "live") throw new Error("这场已经结束了");
    await rateLimit(ctx, "look", session.userId ?? session._id);
    await rateLimit(ctx, "llmGlobal");
    const used: number = await ctx.runQuery(
      internal.sidecar.looksInLastHourInternal,
      { sessionId: args.sessionId },
    );
    // The second half of the budget: estimated LLM spend of this user's looks
    // in the rolling hour (a look that also does a web-search rewrite costs a
    // multiple of a plain one).
    const spend = session.userId
      ? await ctx.runQuery(internal.usage.lookSpendInternal, {
          userId: session.userId,
        })
      : null;
    const overCount = used >= LOOK_BUDGET_PER_HOUR;
    const overCost =
      spend !== null && spend.estCostUsd >= LOOK_BUDGET_USD_PER_HOUR;
    if (overCount || overCost) {
      // Up to budget for this hour: drop the frame and clean up the upload.
      try {
        await ctx.storage.delete(args.storageId);
      } catch {
        // the blob may already be gone
      }
      return { snapshotId: null, overBudget: true };
    }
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
    return { snapshotId, overBudget: false };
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
    await assertCanAccessSessionFromAction(ctx, session);
    if (session.status !== "live") throw new Error("这场已经结束了");
    const text = args.text.trim();
    if (!text) throw new Error("没有听到内容");
    await rateLimit(ctx, "ask", session.userId ?? session._id);
    await rateLimit(ctx, "llmGlobal");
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
    focus: v.optional(
      v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() }),
    ),
    streaming: v.optional(v.boolean()),
    intent: v.optional(
      v.union(v.literal("ask"), v.literal("note"), v.literal("hint")),
    ),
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
      focus: args.focus,
      streaming: args.streaming,
      intent: args.intent,
      createdAt: Date.now(),
    });
  },
});

/**
 * Patch a reply while it is being streamed: the text grows sentence by
 * sentence, and the last patch clears `streaming` and attaches focus/tags.
 */
export const updateAgentRemark = internalMutation({
  args: {
    remarkId: v.id("remarks"),
    text: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    streaming: v.optional(v.boolean()),
    snapshotId: v.optional(v.id("snapshots")),
    focus: v.optional(
      v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() }),
    ),
  },
  handler: async (ctx, args) => {
    const { remarkId, ...patch } = args;
    const filtered = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(filtered).length === 0) return;
    await ctx.db.patch(remarkId, filtered);
  },
});

/** Drop a reply (used when a streamed draft gets replaced wholesale). */
export const deleteAgentRemark = internalMutation({
  args: { remarkId: v.id("remarks") },
  handler: async (ctx, args) => {
    const remark = await ctx.db.get(args.remarkId);
    if (remark) await ctx.db.delete(args.remarkId);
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
    const inserted: Array<{ id: Id<"memories">; text: string }> = [];
    for (const item of args.items) {
      const text = item.text.trim().slice(0, 200);
      if (!text || known.has(text)) continue;
      known.add(text);
      const id = await ctx.db.insert("memories", {
        userId: args.userId,
        text,
        kind: item.kind,
        source: "chat",
        createdAt: Date.now(),
      });
      inserted.push({ id, text });
    }
    return inserted;
  },
});

/** Remember the Supermemory document id of a memory so it can be forgotten there. */
export const setMemorySupermemoryId = internalMutation({
  args: { memoryId: v.id("memories"), supermemoryId: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.memoryId, { supermemoryId: args.supermemoryId });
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
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    return await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(60);
  },
});

export const deleteMemory = mutation({
  args: { memoryId: v.id("memories") },
  handler: async (ctx, args) => {
    const memory = await ctx.db.get(args.memoryId);
    if (!memory) return;
    await assertCanAccessUser(ctx, memory.userId);
    await ctx.db.delete(args.memoryId);
    // “忘掉这条” must forget it in Supermemory too, or it can resurface in the
    // profile that gets merged back into the prompt.
    await ctx.scheduler.runAfter(0, internal.supermemory.forget, {
      namespace: memory.userId,
      ...(memory.supermemoryId
        ? { documentId: memory.supermemoryId }
        : { query: memory.text }),
    });
  },
});

/** “改一下这条”：fix a remembered fact without throwing it away. */
export const updateMemory = mutation({
  args: { memoryId: v.id("memories"), text: v.string() },
  handler: async (ctx, args) => {
    const memory = await ctx.db.get(args.memoryId);
    if (!memory) throw new Error("找不到这条记忆");
    await assertCanAccessUser(ctx, memory.userId);
    const text = args.text.trim().slice(0, 200);
    if (!text) throw new Error("记忆不能为空");
    if (text === memory.text) return;
    await ctx.db.patch(args.memoryId, { text });
    // Keep Supermemory in step: forget the old wording, store the new one.
    await ctx.scheduler.runAfter(0, internal.memorySync.syncMemoryAfterEdit, {
      namespace: memory.userId,
      memoryId: args.memoryId,
      oldText: memory.text,
      ...(memory.supermemoryId ? { oldDocumentId: memory.supermemoryId } : {}),
      newText: text,
    });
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
    await ctx.db.patch(args.sessionId, { persona: args.persona });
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
    await ctx.db.patch(args.sessionId, { title });
  },
});

/** “记一条”：the user adds a memory by hand (kind defaults to 事实). */
export const addMemory = mutation({
  args: {
    userId: v.id("users"),
    text: v.string(),
    kind: v.optional(memoryKindValidator),
  },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const text = args.text.trim().slice(0, 200);
    if (!text) throw new Error("内容不能为空");
    const existing = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(100);
    const duplicate = existing.find((item) => item.text === text);
    if (duplicate) return duplicate._id;
    const memoryId = await ctx.db.insert("memories", {
      userId: args.userId,
      text,
      kind: args.kind ?? "fact",
      source: "manual",
      createdAt: Date.now(),
    });
    // Keep Supermemory in step so the friend actually knows it.
    await ctx.scheduler.runAfter(0, internal.memorySync.rememberMemory, {
      namespace: args.userId,
      memoryId,
      text,
    });
    return memoryId;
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
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) return null;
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
    // Forget the conversation history the agent component keeps for the thread.
    if (session.threadId) {
      await ctx.scheduler.runAfter(0, internal.sidecar.deleteThreadMessages, {
        threadId: session.threadId,
      });
    }
    return null;
  },
});

/** Drop the agent-component messages of a deleted session's thread. */
export const deleteThreadMessages = internalAction({
  args: { threadId: v.string() },
  handler: async (ctx, args) => {
    try {
      await ctx.runMutation(components.agent.threads.deleteAllForThreadIdAsync, {
        threadId: args.threadId as never,
      });
    } catch (error) {
      console.log("deleteThreadMessages failed:", error);
    }
  },
});

/**
 * Wipe everything this user has: sessions (and their remarks, screenshots,
 * files and agent threads), memories (local + Supermemory) and topics.
 * The account row itself stays, so they can keep using the app.
 */
export const clearMyData = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    let sessions = 0;
    let remarks = 0;
    let snapshots = 0;
    let memories = 0;
    let topics = 0;
    const sessionRows = await ctx.db
      .query("sessions")
      .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(200);
    for (const session of sessionRows) {
      const sessionRemarks = await ctx.db
        .query("remarks")
        .withIndex("by_session", (q) => q.eq("sessionId", session._id))
        .take(500);
      for (const remark of sessionRemarks) {
        await ctx.db.delete(remark._id);
        remarks++;
      }
      const sessionSnapshots = await ctx.db
        .query("snapshots")
        .withIndex("by_session", (q) => q.eq("sessionId", session._id))
        .take(500);
      for (const snapshot of sessionSnapshots) {
        try {
          await ctx.storage.delete(snapshot.storageId);
        } catch {
          // already gone
        }
        await ctx.db.delete(snapshot._id);
        snapshots++;
      }
      await ctx.db.delete(session._id);
      sessions++;
      if (session.threadId) {
        await ctx.scheduler.runAfter(0, internal.sidecar.deleteThreadMessages, {
          threadId: session.threadId,
        });
      }
    }
    const memoryRows = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(200);
    for (const memory of memoryRows) {
      await ctx.db.delete(memory._id);
      memories++;
      await ctx.scheduler.runAfter(0, internal.supermemory.forget, {
        namespace: args.userId,
        ...(memory.supermemoryId
          ? { documentId: memory.supermemoryId }
          : { query: memory.text }),
      });
    }
    for (const status of ["pending", "used", "dismissed"] as const) {
      const topicRows = await ctx.db
        .query("topics")
        .withIndex("by_user_status", (q) =>
          q.eq("userId", args.userId).eq("status", status),
        )
        .take(200);
      for (const topic of topicRows) {
        await ctx.db.delete(topic._id);
        topics++;
      }
    }
    return { sessions, remarks, snapshots, memories, topics };
  },
});

/**
 * The newest thing the friend said in a session (its own words, not an error
 * or a scorecard). Used for the home-page “it just said…” notice.
 */
export const latestRemark = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) return null;
    const recent = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(16);
    const hit = recent.find(
      (remark) =>
        remark.role === "agent" &&
        remark.kind !== "summary" &&
        !remark.text.startsWith("⚠️"),
    );
    return hit
      ? {
          _id: hit._id,
          text: hit.text,
          kind: hit.kind,
          createdAt: hit.createdAt,
        }
      : null;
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

/** Realtime list of remarks for a session (drains into the UI as they land). */
export const listRemarks = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) return [];
    // Conversations are long-lived: always serve the NEWEST 200 remarks in
    // chronological order (ascending + take would freeze on the first 200).
    const newest = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(200);
    const ordered = newest.reverse();
    // Resolve a thumbnail URL per screenshot referenced by the remarks shown
    // (the snapshot strip only keeps the latest 12, which drops old ones).
    const snapshotIds = Array.from(
      new Set(
        ordered
          .slice(-80)
          .map((remark) => remark.snapshotId)
          .filter((id): id is NonNullable<typeof id> => Boolean(id)),
      ),
    );
    const urlById = new Map<string, string | null>();
    for (const snapshotId of snapshotIds) {
      const snapshot = await ctx.db.get(snapshotId);
      urlById.set(
        snapshotId,
        snapshot ? await ctx.storage.getUrl(snapshot.storageId) : null,
      );
    }
    return ordered.map((remark) => ({
      ...remark,
      snapshotUrl: remark.snapshotId
        ? (urlById.get(remark.snapshotId) ?? null)
        : null,
    }));
  },
});

/** Latest snapshots with public URLs so the UI can show what was looked at. */
export const listSnapshots = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) return [];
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

/**
 * Substring search across every conversation of a user (the landing page's
 * “search what was said” box). A plain case-insensitive substring match is
 * used instead of the search index because the index didn't match Chinese
 * sub-terms (live check: 「苹果」 found nothing in 「…超级大苹果」). Only the
 * user's most recent sessions are scanned (20 sessions × latest 120 lines),
 * newest first; error rows are skipped.
 */
export const searchAllRemarks = query({
  args: { userId: v.id("users"), term: v.string() },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const needle = args.term.trim().toLowerCase().slice(0, 60);
    if (needle.length < 2) return [];
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_user_startedAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(20);
    const out: Array<{
      _id: Id<"remarks">;
      sessionId: Id<"sessions">;
      sessionTitle: string;
      sessionStatus: string;
      role: string;
      kind: string;
      text: string;
      createdAt: number;
    }> = [];
    for (const session of sessions) {
      const lines = await ctx.db
        .query("remarks")
        .withIndex("by_session", (q) => q.eq("sessionId", session._id))
        .order("desc")
        .take(120);
      for (const hit of lines) {
        if (hit.text.startsWith("⚠️")) continue;
        if (!hit.text.toLowerCase().includes(needle)) continue;
        out.push({
          _id: hit._id,
          sessionId: hit.sessionId,
          sessionTitle: session.title,
          sessionStatus: session.status,
          role: hit.role,
          kind: hit.kind,
          text: hit.text,
          createdAt: hit.createdAt,
        });
        if (out.length >= 60) break;
      }
      if (out.length >= 60) break;
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out.slice(0, 30);
  },
});

/** Substring search of what was said in a session (works for Chinese too). */
export const findRemarks = query({
  args: { sessionId: v.id("sessions"), term: v.string() },
  handler: async (ctx, args) => {
    const session = await assertCanAccessSession(ctx, args.sessionId);
    if (!session) return [];
    const needle = args.term.trim().toLowerCase().slice(0, 60);
    if (!needle) return [];
    const lines = await ctx.db
      .query("remarks")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(600);
    return lines
      .filter(
        (hit) =>
          !hit.text.startsWith("⚠️") && hit.text.toLowerCase().includes(needle),
      )
      .slice(0, 30);
  },
});
