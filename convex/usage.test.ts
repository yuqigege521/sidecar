/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

// Same module set as sidecar.test.ts: only modules without Node APIs.
const modules = import.meta.glob([
  "./**/*.ts",
  "!./**/*.test.ts",
  "!./ai.ts",
  "!./voice.ts",
  "!./web.ts",
  "!./supermemory.ts",
  "!./tts.ts",
  "!./proactive.ts",
  "!./llm.ts",
  "!./parse.ts",
  "!./auth.config.ts",
]);

function makeT() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  return t;
}

describe("usage record + summary", () => {
  it("rolls recorded events into hour / today / week and a by-kind breakdown", async () => {
    const t = makeT();
    const userId = await t.mutation(api.users.login, {
      deviceId: "dev-usage",
      nickname: "阿泽",
    });
    await t.mutation(internal.usage.record, {
      userId,
      kind: "chat",
      inputTokens: 1200,
      outputTokens: 150,
      cachedTokens: 200,
    });
    await t.mutation(internal.usage.record, {
      userId,
      kind: "look",
      inputTokens: 2600,
      outputTokens: 60,
    });
    await t.mutation(internal.usage.record, {
      userId,
      kind: "tts",
      chars: 37,
    });
    await t.mutation(internal.usage.record, { userId, kind: "stt" });
    await t.mutation(internal.usage.record, { userId, kind: "search" });

    const summary = await t.query(api.usage.summary, { userId });
    expect(summary.hour.events).toBe(5);
    expect(summary.hour.llmCalls).toBe(2);
    expect(summary.hour.inputTokens).toBe(3800);
    expect(summary.hour.outputTokens).toBe(210);
    expect(summary.hour.cachedTokens).toBe(200);
    expect(summary.hour.ttsChars).toBe(37);
    expect(summary.hour.sttCalls).toBe(1);
    expect(summary.hour.searches).toBe(1);
    expect(summary.hour.estCostUsd).toBeGreaterThan(0);
    expect(summary.week.events).toBe(5);
    expect(summary.looksLastHour).toBe(1);
    expect(summary.lookBudget).toBe(120);
    expect(summary.lookBudgetUsd).toBeGreaterThan(0);
    expect(summary.lookSpend.looks).toBe(1);
    expect(summary.lookSpend.estCostUsd).toBeGreaterThan(0);
    // TTS characters are priced (estimate) and added into the headline number.
    expect(summary.hour.estTtsCostUsd).toBeGreaterThan(0);
    expect(summary.hour.estTotalUsd).toBeCloseTo(
      summary.hour.estCostUsd + summary.hour.estTtsCostUsd,
      6,
    );
    expect(summary.recent.length).toBe(5);
    expect(summary.pricing.outputPerMillion).toBeGreaterThan(0);
    expect(summary.pricing.ttsPerThousandChars).toBeGreaterThan(0);
    const lookRow = summary.byKind.find((row) => row.kind === "look");
    expect(lookRow?.inputTokens).toBe(2600);
  });

  it("only the owner of the row may read its usage", async () => {
    const t = makeT();
    const bob = t.withIdentity({ subject: "user_01USAGEBOB" });
    const bobId = await bob.mutation(api.users.loginWithWorkos, {});
    // The owner reads their (empty) summary fine.
    await expect(bob.query(api.usage.summary, { userId: bobId })).resolves.toBeTruthy();
    // Someone else cannot.
    const alice = t.withIdentity({ subject: "user_01USAGEALICE" });
    await expect(alice.query(api.usage.summary, { userId: bobId })).rejects.toThrow();
  });

  it("does not count looks from more than an hour ago against the budget", async () => {
    // The recent two-hour event is also "today" in every environment. The
    // original wall-clock assertion failed when CI ran just after midnight.
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 25, 12));
    try {
      const t = makeT();
      const userId = await t.mutation(api.users.login, {
        deviceId: "dev-usage2",
        nickname: "阿泽",
      });
      const now = Date.now();
      await t.run(async (ctx) => {
        await ctx.db.insert("usageEvents", { userId, kind: "look", at: now - 2 * 3_600_000 });
        await ctx.db.insert("usageEvents", { userId, kind: "look", at: now - 10 * 60_000 });
      });
      const summary = await t.query(api.usage.summary, { userId });
      expect(summary.looksLastHour).toBe(1);
      // The cost side of the budget only counts the look inside the hour too.
      expect(summary.lookSpend.looks).toBe(1);
      expect(summary.today.events).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("purgeOldUsage", () => {
  it("deletes events older than the retention window and keeps newer ones", async () => {
    const t = makeT();
    const userId = await t.mutation(api.users.login, {
      deviceId: "dev-usage3",
      nickname: "阿泽",
    });
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("usageEvents", { userId, kind: "chat", at: now - 100 * 86_400_000 });
      await ctx.db.insert("usageEvents", { userId, kind: "chat", at: now - 1 * 86_400_000 });
    });
    const removed = await t.mutation(internal.cleanup.purgeOldUsage, { retentionDays: 90 });
    expect(removed).toBe(1);
    const left = await t.run(async (ctx) => ctx.db.query("usageEvents").collect());
    expect(left.length).toBe(1);
    expect(left[0].kind).toBe("chat");
  });
});
