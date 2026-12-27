// The conversation log: the `remarks` table is the single source of truth for what
// was said (user lines, screen remarks, streamed replies, proactive lines,
// recaps), plus the substring search over it.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import {
  remarkKindValidator,
} from "./schema";
import { assertCanAccessSession, assertCanAccessUser } from "./authz";
import type { Doc, Id } from "./_generated/dataModel";
import { allowsAutonomousSpeech } from "./attention";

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
    for (const remark of trailing) await ctx.db.delete("remarks", remark._id);
    await ctx.scheduler.runAfter(0, internal.ai.replyToUser, {
      sessionId: args.sessionId,
      userMessageId: lastUser._id,
      text: lastUser.text,
      recordUser: false,
    });
    return { text: lastUser.text, removed: trailing.length };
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
    autonomous: v.optional(v.boolean()),
    expectedAttentionVersion: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    let owner: Doc<"users"> | null = null;
    if (args.autonomous) {
      const session = await ctx.db.get("sessions", args.sessionId);
      const user = session?.userId ? await ctx.db.get("users", session.userId) : null;
      if (
        args.expectedAttentionVersion === undefined ||
        !allowsAutonomousSpeech(user, Date.now()) ||
        (user?.attentionVersion ?? 0) !== args.expectedAttentionVersion
      ) return null;
      owner = user;
    }
    const id = await ctx.db.insert("remarks", {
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
    // One shared cadence for all autonomous remarks, not one per source.
    if (owner && (args.kind === "remark" || args.kind === "proactive")) {
      await ctx.db.patch("users", owner._id, {
        lastProactiveAt: Date.now(),
        nextProactiveAt: Date.now() + (owner.proactiveCadenceMinutes ?? 45) * 60_000,
      });
    }
    return id;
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
    await ctx.db.patch("remarks", remarkId, filtered);
  },
});

/** Drop a reply (used when a streamed draft gets replaced wholesale). */
export const deleteAgentRemark = internalMutation({
  args: { remarkId: v.id("remarks") },
  handler: async (ctx, args) => {
    const remark = await ctx.db.get("remarks", args.remarkId);
    if (remark) await ctx.db.delete("remarks", args.remarkId);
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
      const snapshot = await ctx.db.get("snapshots", snapshotId);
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
