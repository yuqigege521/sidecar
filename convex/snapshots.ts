// Screen snapshots: stored screenshots, the activity label the model recognised
// on them, and the per-hour screen-look count.

import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { assertCanAccessSession } from "./authz";
import { LOOK_BUDGET_PER_HOUR } from "./lookBudget";
import { frameTimeline } from "./frameTimeline";

/** Save the screenshot row, then let the agent react in the background. */
export const recordSnapshot = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    note: v.optional(v.string()),
    displayId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("snapshots", {
      sessionId: args.sessionId,
      storageId: args.storageId,
      takenAt: Date.now(),
      note: args.note,
      displayId: args.displayId,
    });
  },
});

/** Attach what the model recognized the user doing on this screenshot. */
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
