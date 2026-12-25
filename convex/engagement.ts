import { v } from "convex/values";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { assertCanAccessUser } from "./authz";
import { msUntilQuietEnd } from "./quiet";

/** A lightweight application-active signal, distinct from login history. */
export const heartbeat = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await assertCanAccessUser(ctx, args.userId);
    const cadence = user.proactiveCadenceMinutes ?? 45;
    const previous = user.lastProactiveAt ?? user.createdAt;
    await ctx.db.patch("users", user._id, {
      lastSeenAt: Date.now(),
      // Existing rows predating the cursor are migrated lazily the first time
      // their owner actually uses the app, not merely by the output cron.
      ...(user.nextProactiveAt === undefined && user.proactiveEnabled !== false
        ? { nextProactiveAt: previous + cadence * 60_000 }
        : {}),
    });
  },
});

/** Due work only: no arbitrary oldest-100-user limit, and no sidelining of new users. */
export const dueUsers = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(args.limit, 50));
    return await ctx.db
      .query("users")
      .withIndex("by_next_proactive_at", (q) =>
        q.lt("nextProactiveAt", Date.now()),
      )
      .order("asc")
      .take(limit);
  },
});

/** Atomically reserve the next proactive generation for this account. */
export const claimProactive = internalMutation({
  args: { userId: v.id("users"), force: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const user = await ctx.db.get("users", args.userId);
    if (!user) return false;
    // Force is an explicit button click: it may bypass opt-out, quiet hours,
    // cadence and a stale passive heartbeat. Unsolicited cron calls keep every
    // silence gate. Both paths still share the same atomic short hold.
    if (!args.force) {
      if (user.proactiveEnabled === false) return false;
      // An open application/voice session can listen; a stale live row alone
      // must never keep producing lines into an unattended desktop.
      if (now - user.lastSeenAt > 5 * 60_000) return false;
      const quietFor = msUntilQuietEnd(user, now);
      if (quietFor > 0) {
        await ctx.db.patch("users", user._id, { nextProactiveAt: now + quietFor });
        return false;
      }
      if (user.nextProactiveAt !== undefined && now < user.nextProactiveAt) return false;
    }
    if (args.force && user.lastProactiveAt && now - user.lastProactiveAt < 8 * 60_000) return false;
    await ctx.db.patch("users", user._id, {
      lastProactiveAt: now,
      nextProactiveAt: now + 8 * 60_000,
    });
    return true;
  },
});
