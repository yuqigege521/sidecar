import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { assertCanAccessUser } from "./authz";
import { LOOK_BUDGET_PER_HOUR, LOOK_BUDGET_USD_PER_HOUR } from "./lookBudget";
import {
  LLM_MODEL_LABEL,
  LLM_PRICING,
  TTS_PRICING,
  lookSpendInHour,
  summarizeUsage,
} from "./usageMath";

/**
 * Record one billable call for the personal-center usage stats. Written by
 * the LLM call sites (ai.ts / proactive.ts) and by the voice / tts actions;
 * `userId` is omitted for anonymous work, which then shows up nowhere.
 */
export const record = internalMutation({
  args: {
    userId: v.optional(v.id("users")),
    sessionId: v.optional(v.id("sessions")),
    kind: v.string(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    cachedTokens: v.optional(v.number()),
    chars: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("usageEvents", {
      ...(args.userId ? { userId: args.userId } : {}),
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      kind: args.kind.slice(0, 24),
      ...(args.inputTokens !== undefined
        ? { inputTokens: Math.max(0, Math.round(args.inputTokens)) }
        : {}),
      ...(args.outputTokens !== undefined
        ? { outputTokens: Math.max(0, Math.round(args.outputTokens)) }
        : {}),
      ...(args.cachedTokens !== undefined
        ? { cachedTokens: Math.max(0, Math.round(args.cachedTokens)) }
        : {}),
      ...(args.chars !== undefined
        ? { chars: Math.max(0, Math.round(args.chars)) }
        : {}),
      at: Date.now(),
    });
  },
});

/**
 * Cost side of the screen-look budget: the estimated LLM spend of the user's
 * looks in the rolling hour (read by the `look` action).
 */
export const lookSpendInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const events = await ctx.db
      .query("usageEvents")
      .withIndex("by_user_at", (q) =>
        q.eq("userId", args.userId).gte("at", now - 3_600_000),
      )
      .order("desc")
      .take(500);
    return lookSpendInHour(events, now);
  },
});

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The personal center's usage numbers: totals for the last hour / today (the
 * user's local day) / the last 7 days, a per-kind breakdown for the week, the
 * most recent events and how much of the hourly screen-look budget is left.
 * Only the owner of the row may read it (see authz.ts).
 */
export const summary = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await assertCanAccessUser(ctx, args.userId);
    const now = Date.now();
    // Newest first; the summaries below don't care about order, and `recent`
    // wants the newest rows right at the front.
    const events = await ctx.db
      .query("usageEvents")
      .withIndex("by_user_at", (q) =>
        q.eq("userId", args.userId).gte("at", now - WEEK_MS),
      )
      .order("desc")
      .take(3000);
    const stats = summarizeUsage(events, now, user.tzOffsetMinutes);
    const recent = events.slice(0, 12).map((event) => ({
      kind: event.kind,
      at: event.at,
      inputTokens: event.inputTokens ?? 0,
      outputTokens: event.outputTokens ?? 0,
      chars: event.chars ?? 0,
    }));
    const looksLastHour = events.filter(
      (event) => event.kind === "look" && event.at >= now - 3_600_000,
    ).length;
    const lookSpend = lookSpendInHour(events, now);
    return {
      ...stats,
      recent,
      lookBudget: LOOK_BUDGET_PER_HOUR,
      lookBudgetUsd: LOOK_BUDGET_USD_PER_HOUR,
      looksLastHour,
      lookSpend,
      pricing: {
        model: LLM_MODEL_LABEL,
        inputPerMillion: LLM_PRICING.inputPerMillion,
        cachedInputPerMillion: LLM_PRICING.cachedInputPerMillion,
        outputPerMillion: LLM_PRICING.outputPerMillion,
        ttsPerThousandChars: TTS_PRICING.usdPerThousandChars,
      },
    };
  },
});
