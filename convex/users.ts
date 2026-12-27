import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { assertCanAccessUser } from "./authz";
import { rateLimit } from "./rates";

/** Commit a direct user turn once, before its request-scoped model work starts. */
export const markUserMessage = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
    // Opaque client-generated idempotency key, never the transcript itself.
    clientRequestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.clientRequestId !== undefined) {
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(args.clientRequestId)) {
        throw new Error("Invalid user-turn request id");
      }
      const existing = await ctx.db.query("remarks")
        .withIndex("by_session_request", (q) =>
          q.eq("sessionId", args.sessionId).eq("clientRequestId", args.clientRequestId)
        ).first();
      if (existing) return null;
    }
    return await ctx.db.insert("remarks", {
      sessionId: args.sessionId,
      role: "user",
      kind: "user",
      text: args.text,
      clientRequestId: args.clientRequestId,
      createdAt: Date.now(),
    });
  },
});

/** Clamp a browser timezone offset (minutes) to a sane range. */
function normalizeTz(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(-840, Math.min(840, Math.round(value)));
}

/** Enter the app: find or create the local device's user row. */
export const login = mutation({
  args: {
    deviceId: v.string(),
    nickname: v.string(),
    lang: v.optional(v.union(v.literal("zh"), v.literal("en"))),
    tzOffsetMinutes: v.optional(v.number()),
  },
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
    const tz = normalizeTz(args.tzOffsetMinutes);
    if (existing) {
      await ctx.db.patch("users", existing._id, {
        nickname,
        lastSeenAt: now,
        ...(existing.lang === undefined && args.lang ? { lang: args.lang } : {}),
        ...(tz !== undefined ? { tzOffsetMinutes: tz } : {}),
      });
      return existing._id;
    }
    return await ctx.db.insert("users", {
      deviceId,
      nickname,
      proactiveEnabled: true,
      proactiveCadenceMinutes: 45,
      ...(args.lang ? { lang: args.lang } : {}),
      ...(tz !== undefined ? { tzOffsetMinutes: tz } : {}),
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
  args: {
    nickname: v.optional(v.string()),
    tzOffsetMinutes: v.optional(v.number()),
    lang: v.optional(v.union(v.literal("zh"), v.literal("en"))),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("请先登录");
    const subject = identity.subject;
    await rateLimit(ctx, "logins", `workos:${subject}`);
    const provided = args.nickname?.trim().slice(0, 24);
    const tz = normalizeTz(args.tzOffsetMinutes);
    const now = Date.now();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_workos", (q) => q.eq("workosId", subject))
      .first();
    const derived =
      (identity.name?.trim() || identity.email?.split("@")[0] || "")
        .trim()
        .slice(0, 24) || undefined;
    if (existing) {
      const patch: {
        lastSeenAt: number;
        nickname?: string;
        tzOffsetMinutes?: number;
        lang?: "zh" | "en";
      } = {
        lastSeenAt: now,
        ...(existing.lang === undefined && args.lang ? { lang: args.lang } : {}),
      };
      if (provided) patch.nickname = provided;
      // An account created before a name was known shows the placeholder
      // “朋友”; upgrade it as soon as a real name is available.
      else if (derived && (!existing.nickname || existing.nickname === "朋友")) {
        patch.nickname = derived;
      }
      if (tz !== undefined) patch.tzOffsetMinutes = tz;
      await ctx.db.patch("users", existing._id, patch);
      return existing._id;
    }
    return await ctx.db.insert("users", {
      deviceId: `workos:${subject}`,
      workosId: subject,
      nickname: provided || derived || "朋友",
      proactiveEnabled: true,
      proactiveCadenceMinutes: 45,
      ...(args.lang ? { lang: args.lang } : {}),
      ...(tz !== undefined ? { tzOffsetMinutes: tz } : {}),
      createdAt: now,
      lastSeenAt: now,
    });
  },
});

/** Rename the app's way of addressing a user (“改称呼”). */
export const setNickname = mutation({
  args: { userId: v.id("users"), nickname: v.string() },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const nickname = args.nickname.trim().slice(0, 24);
    if (!nickname) throw new Error("称呼不能为空");
    await ctx.db.patch("users", args.userId, { nickname });
  },
});

/** Night-time silence: on/off, the local hour window, and the current tz offset. */
export const setQuietHours = mutation({
  args: {
    userId: v.id("users"),
    enabled: v.boolean(),
    startHour: v.optional(v.number()),
    endHour: v.optional(v.number()),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const clampHour = (hour: number) => Math.max(0, Math.min(23, Math.round(hour)));
    const patch: {
      quietHoursEnabled: boolean;
      quietStartHour?: number;
      quietEndHour?: number;
      tzOffsetMinutes?: number;
    } = { quietHoursEnabled: args.enabled };
    if (args.startHour !== undefined) patch.quietStartHour = clampHour(args.startHour);
    if (args.endHour !== undefined) patch.quietEndHour = clampHour(args.endHour);
    const tz = normalizeTz(args.tzOffsetMinutes);
    if (tz !== undefined) patch.tzOffsetMinutes = tz;
    await ctx.db.patch("users", args.userId, patch);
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
  handler: async (ctx, args) => await ctx.db.get("users", args.userId),
});

/** Store the interface language ("zh" | "en"); the model answers in it too. */
export const setLang = mutation({
  args: {
    userId: v.id("users"),
    lang: v.union(v.literal("zh"), v.literal("en")),
  },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    await ctx.db.patch("users", args.userId, { lang: args.lang });
  },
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
    const current = await ctx.db.get("users", args.userId);
    const cadence = args.cadenceMinutes !== undefined
      ? Math.max(5, Math.min(240, args.cadenceMinutes))
      : (current?.proactiveCadenceMinutes ?? 45);
    await ctx.db.patch("users", args.userId, {
      proactiveEnabled: args.enabled,
      ...(args.cadenceMinutes !== undefined
        ? { proactiveCadenceMinutes: cadence }
        : {}),
      ...(args.enabled
        ? { nextProactiveAt: Date.now() + cadence * 60_000 }
        : { nextProactiveAt: undefined }),
    });
  },
});

/** Persist the user-wide quiet preference, and fence off older queued work. */
export const setAttention = mutation({
  args: {
    userId: v.id("users"),
    mode: v.union(v.literal("normal"), v.literal("respond_only")),
  },
  handler: async (ctx, args) => {
    const current = await assertCanAccessUser(ctx, args.userId);
    const before = current?.attentionMode ?? "normal";
    if (before === args.mode) return;
    const cadence = current?.proactiveCadenceMinutes ?? 45;
    await ctx.db.patch("users", args.userId, {
      attentionMode: args.mode,
      attentionVersion: (current?.attentionVersion ?? 0) + 1,
      nextProactiveAt: args.mode === "normal" ? Date.now() + cadence * 60_000 : undefined,
    });
  },
});

/** Only this owner sees whether autonomous speech/UI notifications are allowed. */
export const getAttention = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await assertCanAccessUser(ctx, args.userId);
    return {
      enabled: user.proactiveEnabled !== false && user.attentionMode !== "respond_only",
      mode: user.attentionMode ?? "normal",
      version: user.attentionVersion ?? 0,
    };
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
    const user = await ctx.db.get("users", args.userId);
    // Claiming already paused work for eight minutes; an actual delivery moves
    // the next opening back to the user's selected cadence.
    const now = Date.now();
    await ctx.db.patch("users", args.userId, {
      lastProactiveAt: now,
      nextProactiveAt: now + (user?.proactiveCadenceMinutes ?? 45) * 60_000,
    });
  },
});
