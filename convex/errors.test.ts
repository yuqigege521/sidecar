/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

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

describe("error log", () => {
  it("stores a client error for its owner, truncated, and shows it in recent()", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_ERRLOG_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    await alice.mutation(api.errors.reportClient, {
      message: `boom ${"x".repeat(800)}`,
      where: "window.error test.js",
      userId: aliceId,
    });
    const rows = await alice.query(api.errors.recent, { userId: aliceId });
    expect(rows.length).toBe(1);
    expect(rows[0].source).toBe("client");
    expect(rows[0].where).toBe("window.error test.js");
    expect(rows[0].message.startsWith("boom ")).toBe(true);
    expect(rows[0].message.length).toBeLessThanOrEqual(500);
  });

  it("drops blank messages and refuses another account's userId", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_ERRLOG_A2", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const bob = t.withIdentity({ subject: "user_ERRLOG_B2", name: "Bob" });
    await bob.mutation(api.users.loginWithWorkos, {});
    await alice.mutation(api.errors.reportClient, { message: "   ", userId: aliceId });
    // Bob cannot attach an error to Alice's row — the row is dropped (no userId).
    await bob.mutation(api.errors.reportClient, { message: "bob noise", userId: aliceId });
    expect(await alice.query(api.errors.recent, { userId: aliceId })).toEqual([]);
    await expect(
      bob.query(api.errors.recent, { userId: aliceId }),
    ).rejects.toThrow();
  });

  it("records server errors via the internal mutation and limits recent() to 7 days", async () => {
    const t = makeT();
    const userId = await t.mutation(api.users.login, {
      deviceId: "dev-errlog",
      nickname: "阿泽",
    });
    await t.mutation(internal.errors.recordServerError, {
      userId,
      where: "ai.replyToUser",
      message: "model exploded",
    });
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("errorEvents", {
        userId,
        source: "server",
        where: "ai.greet",
        message: "old failure",
        at: now - 8 * 86_400_000,
      });
    });
    const rows = await t.query(api.errors.recent, { userId });
    expect(rows.length).toBe(1);
    expect(rows[0].message).toBe("model exploded");
    expect(rows[0].source).toBe("server");
  });
});

describe("purgeOldErrors", () => {
  it("deletes error rows older than the retention window", async () => {
    const t = makeT();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("errorEvents", {
        source: "server",
        where: "x",
        message: "old",
        at: now - 40 * 86_400_000,
      });
      await ctx.db.insert("errorEvents", {
        source: "server",
        where: "x",
        message: "new",
        at: now - 86_400_000,
      });
    });
    const removed = await t.mutation(internal.cleanup.purgeOldErrors, {
      retentionDays: 30,
    });
    expect(removed).toBe(1);
    const left = await t.run(async (ctx) => ctx.db.query("errorEvents").collect());
    expect(left.length).toBe(1);
    expect(left[0].message).toBe("new");
  });
});
