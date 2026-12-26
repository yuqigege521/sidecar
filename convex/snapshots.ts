// Screen snapshots: stored screenshots, the activity label the model recognised
// on them, and the per-hour screen-look count.

import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { assertCanAccessSession } from "./authz";
import type { Id } from "./_generated/dataModel";
import { LOOK_BUDGET_PER_HOUR } from "./lookBudget";
import { frameTimeline } from "./frameTimeline";

/** Save the screenshot row, then let the agent react in the background. */
export const recordSnapshot = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    note: v.optional(v.string()),
    capturedAt: v.optional(v.number()),
    previousSnapshotId: v.optional(v.id("snapshots")),
    displayId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.previousSnapshotId) {
      const previous = await ctx.db.get("snapshots", args.previousSnapshotId);
      if (!previous || previous.sessionId !== args.sessionId) {
        throw new Error("上一帧截图不属于这场对话");
      }
    }
    const takenAt = typeof args.capturedAt === "number" && Number.isFinite(args.capturedAt)
      ? args.capturedAt
      : Date.now();
    return await ctx.db.insert("snapshots", {
      sessionId: args.sessionId,
      storageId: args.storageId,
      takenAt,
      previousSnapshotId: args.previousSnapshotId,
      note: args.note,
      displayId: args.displayId,
    });
  },
});

/** Attach what the model recognized the user doing on this screenshot. */
/** Store a requested pair atomically; unused or invalid predecessors are removed. */
export const recordSnapshotPair = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    previousStorageId: v.optional(v.id("_storage")),
    capturedAt: v.optional(v.number()),
    previousCapturedAt: v.optional(v.number()),
    displayId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Id<"snapshots">> => {
    const previous = args.previousStorageId !== args.storageId
      && ((!args.previousCapturedAt && !args.capturedAt)
        || (args.previousCapturedAt !== undefined && args.capturedAt !== undefined
          && args.capturedAt >= args.previousCapturedAt
          && args.capturedAt - args.previousCapturedAt <= 5000))
      ? args.previousStorageId
      : undefined;
    if (args.previousStorageId && args.previousStorageId !== previous
        && args.previousStorageId !== args.storageId) {
      await ctx.storage.delete(args.previousStorageId);
    }
    try {
      let previousSnapshotId: Id<"snapshots"> | undefined;
      if (previous) {
        previousSnapshotId = await ctx.db.insert("snapshots", {
          sessionId: args.sessionId,
          storageId: previous,
          takenAt: typeof args.previousCapturedAt === "number" && Number.isFinite(args.previousCapturedAt)
            ? args.previousCapturedAt : Date.now(),
          displayId: args.displayId,
        });
      }
      // Inserts run in one mutation, so the two records commit or roll back
      // together. Storage deletion above is only the unusable upload cleanup.
      return await ctx.db.insert("snapshots", {
        sessionId: args.sessionId,
        storageId: args.storageId,
        takenAt: typeof args.capturedAt === "number" && Number.isFinite(args.capturedAt)
          ? args.capturedAt : Date.now(),
        previousSnapshotId,
        note: args.note,
        displayId: args.displayId,
      });
    } catch (error) {
      for (const id of [args.previousStorageId, args.storageId]) {
        if (!id) continue;
        try { await ctx.storage.delete(id); } catch { /* best-effort rollback */ }
      }
      throw error;
    }
  },
});

export const setSnapshotActivity = internalMutation({
  args: { snapshotId: v.id("snapshots"), activity: v.string() },
  handler: async (ctx, args) => {
    const snapshot = await ctx.db.get("snapshots", args.snapshotId);
    if (!snapshot) return;
    await ctx.db.patch("snapshots", args.snapshotId, { activity: args.activity.slice(0, 40) });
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

export const sceneTimelineInternal = internalQuery({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args) => {
    const recent = await ctx.db
      .query("snapshots")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(12);
    return frameTimeline(recent, Date.now());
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

export const getSnapshotInternal = internalQuery({
  args: { snapshotId: v.id("snapshots") },
  handler: async (ctx, args) => await ctx.db.get("snapshots", args.snapshotId),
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
