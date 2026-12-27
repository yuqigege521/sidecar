import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

describe("one direct user turn produces one reply", () => {
  afterEach(() => vi.useRealTimers());

  it("atomically deduplicates concurrent deliveries of one request id", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, {
      ...import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./ai.ts", "!./llm.ts"]),
      "./ai.ts": () => import("./testingAi"),
    });
    rateLimiterTest.register(t);
    const userId = await t.mutation(api.users.login, { deviceId: "dedupe-user", nickname: "Test" });
    const sessionId = await t.run(async (ctx) => await ctx.db.insert("sessions", {
      userId, title: "Dedupe", persona: "friend", status: "live", startedAt: Date.now(),
    }));
    await Promise.all([
      t.action(api.sidecar.ask, { sessionId, text: "谁是今年的获奖者？", clientRequestId: "7d976220-175b-437b-a283-034143c45b64" }),
      t.action(api.sidecar.ask, { sessionId, text: "谁是今年的获奖者？", clientRequestId: "7d976220-175b-437b-a283-034143c45b64" }),
    ]);
    expect(await t.run(async (ctx) => await ctx.db.query("remarks").collect())).toHaveLength(1);
    await vi.runAllTimersAsync();
    await t.finishInProgressScheduledFunctions();
    const rows = await t.run(async (ctx) => await ctx.db.query("remarks").collect());
    expect(rows.filter((row) => row.role === "user")).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "reply")).toHaveLength(1);
    expect(rows[0].clientRequestId).toBe("7d976220-175b-437b-a283-034143c45b64");
  });

  it("does not discard a separately requested message with the same text", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, {
      ...import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./ai.ts", "!./llm.ts"]),
      "./ai.ts": () => import("./testingAi"),
    });
    rateLimiterTest.register(t);
    const sessionId = await t.run(async (ctx) => await ctx.db.insert("sessions", {
      title: "Repeat", persona: "friend", status: "live", startedAt: Date.now(),
    }));
    for (const clientRequestId of ["4a0e860b-273c-419e-bbcb-5a71092115d7", "3fe99b29-2181-476a-b043-a91b76929e46"]) {
      await t.action(api.sidecar.ask, { sessionId, text: "再说一次", clientRequestId });
    }
    await vi.runAllTimersAsync();
    await t.finishInProgressScheduledFunctions();
    const rows = await t.run(async (ctx) => await ctx.db.query("remarks").collect());
    expect(rows.filter((row) => row.role === "user")).toHaveLength(2);
    expect(rows.filter((row) => row.kind === "reply")).toHaveLength(2);
  });

  it("keeps idempotency scoped to the owner-authorized session", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, {
      ...import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./ai.ts", "!./llm.ts"]),
      "./ai.ts": () => import("./testingAi"),
    });
    rateLimiterTest.register(t);
    const ids = await t.run(async (ctx) => [
      await ctx.db.insert("sessions", { title: "One", persona: "friend", status: "live", startedAt: Date.now() }),
      await ctx.db.insert("sessions", { title: "Two", persona: "friend", status: "live", startedAt: Date.now() }),
    ]);
    const requestId = "dac0a1d7-78b2-477c-837e-00c9ba384d03";
    await t.mutation(api.users.login, { deviceId: "invalid-id-user", nickname: "Test" });
    await expect(t.action(api.sidecar.ask, {
      sessionId: ids[0], text: "x", clientRequestId: "bad",
    })).rejects.toThrow("Invalid user-turn request id");
    await t.action(api.sidecar.ask, { sessionId: ids[0], text: "question", clientRequestId: requestId });
    await t.action(api.sidecar.ask, { sessionId: ids[1], text: "question", clientRequestId: requestId });
    // Both sessions are allowed; the id is not a global suppression token.
    await vi.runAllTimersAsync();
    await t.finishInProgressScheduledFunctions();
    const rows = await t.run(async (ctx) => await ctx.db.query("remarks").collect());
    expect(rows.filter((row) => row.sessionId === ids[0] && row.role === "user")).toHaveLength(1);
    expect(rows.filter((row) => row.sessionId === ids[1] && row.role === "user")).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "reply")).toHaveLength(2);
  });
});
