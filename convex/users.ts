import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { assertCanAccessUser } from "./authz";
import { rateLimit } from "./rates";

/** Enter the app: find or create the local device's user row. */
export const login = mutation({
  args: { deviceId: v.string(), nickname: v.string() },
  handler: async (ctx, args) => {
    const deviceId = args.deviceId.trim();
    const nickname = args.nickname.trim().slice(0, 24) || "朋友";
    if (!deviceId) throw new Error("缺少设备标识");
    await rateLimit(ctx, "logins", `device:${deviceId}`);
    const existing = await ctx.db
      .query("users")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { nickname, lastSeenAt: now });
      return existing._id;
    }
    return await ctx.db.insert("users", {
      deviceId,
      nickname,
      proactiveEnabled: true,
      proactiveCadenceMinutes: 45,
      createdAt: now,
      lastSeenAt: now,
    });
  },
});

export const getByDevice = query({
  args: { deviceId: v.string() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("users")
      .withIndex("by_device", (q) => q.eq("deviceId", args.deviceId))
      .first(),
});

/**
 * WorkOS AuthKit sign-in: find or create the user for the signed-in WorkOS
 * identity. The identity is verified by Convex from the JWT (`ctx.auth`), so a
 * client can never claim someone else's account. Returns the user's id.
 */
export const loginWithWorkos = mutation({
  args: { nickname: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("请先登录");
    const subject = identity.subject;
    await rateLimit(ctx, "logins", `workos:${subject}`);
    const provided = args.nickname?.trim().slice(0, 24);
    const now = Date.now();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_workos", (q) => q.eq("workosId", subject))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        ...(provided ? { nickname: provided } : {}),
        lastSeenAt: now,
      });
      return existing._id;
    }
    const fallback =
      (identity.name?.trim() || identity.email?.split("@")[0] || "朋友").slice(0, 24) ||
      "朋友";
    return await ctx.db.insert("users", {
      deviceId: `workos:${subject}`,
      workosId: subject,
      nickname: provided || fallback,
      proactiveEnabled: true,
      proactiveCadenceMinutes: 45,
      createdAt: now,
      lastSeenAt: now,
    });
  },
});

/** The signed-in user (WorkOS mode); null when signed out or not yet created. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return await ctx.db
      .query("users")
      .withIndex("by_workos", (q) => q.eq("workosId", identity.subject))
      .first();
  },
});

export const getInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => await ctx.db.get(args.userId),
});

/** Turn proactive check-ins on or off for a user. */
export const setProactive = mutation({
  args: {
    userId: v.id("users"),
    enabled: v.boolean(),
    cadenceMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    await ctx.db.patch(args.userId, {
      proactiveEnabled: args.enabled,
      ...(args.cadenceMinutes !== undefined
        ? { proactiveCadenceMinutes: Math.max(5, Math.min(240, args.cadenceMinutes)) }
        : {}),
    });
  },
});

/** All users, for the proactive cron scan (bounded). */
export const listUsersInternal = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.db.query("users").take(100),
});

export const markProactive = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, { lastProactiveAt: Date.now() });
  },
});
