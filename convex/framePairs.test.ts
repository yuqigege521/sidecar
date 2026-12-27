import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./ai.ts", "!./llm.ts"]);

describe("adjacent snapshot storage", () => {
  it("keeps the requested ordered pair and display source", async () => {
    const t = convexTest(schema, modules);
    const sessionId = await t.run(async (ctx) => ctx.db.insert("sessions", {
      title: "pair", persona: "friend", status: "live", startedAt: Date.now(),
    }));
    const ids = await t.run(async (ctx) => [
      await ctx.storage.store(new Blob(["old"])),
      await ctx.storage.store(new Blob(["current"])),
    ]);
    const now = Date.now();
    const snapshotId = await t.mutation(internal.snapshots.recordSnapshotPair, {
      sessionId, previousStorageId: ids[0], storageId: ids[1],
      previousCapturedAt: now - 500, capturedAt: now, displayId: "monitor-1",
    });
    const snapshot = await t.run(async (ctx) => ctx.db.get("snapshots", snapshotId));
    expect(snapshot?.previousSnapshotId).toBeDefined();
    expect(snapshot?.displayId).toBe("monitor-1");
    const previousSnapshot = await t.run(async (ctx) => ctx.db.get("snapshots", snapshot!.previousSnapshotId!));
    expect((snapshot?.takenAt ?? 0) - (previousSnapshot?.takenAt ?? 0)).toBe(500);
  });

  it("removes an unusable predecessor instead of retaining an orphan file", async () => {
    const t = convexTest(schema, modules);
    const sessionId = await t.run(async (ctx) => ctx.db.insert("sessions", {
      title: "pair", persona: "friend", status: "live", startedAt: Date.now(),
    }));
    const ids = await t.run(async (ctx) => [
      await ctx.storage.store(new Blob(["stale"])),
      await ctx.storage.store(new Blob(["current"])),
    ]);
    const now = Date.now();
    const snapshotId = await t.mutation(internal.snapshots.recordSnapshotPair, {
      sessionId, previousStorageId: ids[0], storageId: ids[1],
      previousCapturedAt: now - 20_000, capturedAt: now,
    });
    const snapshot = await t.run(async (ctx) => ctx.db.get("snapshots", snapshotId));
    expect(snapshot?.previousSnapshotId).toBeUndefined();
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(ids[0])))).toBe(false);
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(ids[1])))).toBe(true);
  });

  it("persists the requested pair before generating its direct answer", async () => {
    vi.useFakeTimers();
    try {
    const t = convexTest(schema, {
      ...import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./ai.ts", "!./llm.ts"]),
      "./ai.ts": () => import("./testingAi"),
    });
    rateLimiterTest.register(t);
    const sessionId = await t.run(async (ctx) => ctx.db.insert("sessions", {
      title: "pair request", persona: "friend", status: "live", startedAt: Date.now(),
    }));
    const [before, current] = await t.run(async (ctx) => [
      await ctx.storage.store(new Blob(["before"], { type: "image/jpeg" })),
      await ctx.storage.store(new Blob(["current"], { type: "image/jpeg" })),
    ]);
    const capturedAt = Date.now();
    await t.action(api.sidecar.ask, {
      sessionId, text: "这个怎么处理？",
      framePair: { previousStorageId: before, storageId: current, previousCapturedAt: capturedAt - 500, capturedAt },
    });
    // The input is committed once up front; no model call is scheduled until
    // both frames are durable. It must not insert the user line a second time.
    expect((await t.run(async (ctx) => ctx.db.query("remarks").collect())).map((row) => row.kind)).toEqual(["user"]);
    vi.runAllTimers();
    await t.finishInProgressScheduledFunctions();
    const completed = await t.run(async (ctx) => ctx.db.query("remarks").collect());
    expect(completed.map((row) => row.kind)).toEqual(["user", "reply"]);
    expect(completed[1].text).toContain("received 2 image(s)");
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(before)))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
