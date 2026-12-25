import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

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

async function user(t: ReturnType<typeof makeT>, id: string) {
  return await t.mutation(api.users.login, { deviceId: id, nickname: "测试" });
}

async function session(t: ReturnType<typeof makeT>, userId: Id<"users">) {
  return await t.run(async (ctx) =>
    await ctx.db.insert("sessions", {
      userId, title: "清理测试", persona: "friend", status: "live", startedAt: Date.now(),
    }),
  );
}

async function drain(t: ReturnType<typeof makeT>, jobId: Id<"cleanupJobs">) {
  // Advance the durable workflow explicitly. This avoids treating the count of
  // unrelated third-party side effects as a sign of an infinite scheduler loop.
  for (let i = 0; i < 350; i++) {
    const job = await t.query(internal.cleanupTasks.cleanupProgress, { jobId });
    if (job?.stage === "done") return;
    await t.mutation(internal.cleanupTasks.processCleanup, { jobId });
  }
  throw new Error("cleanup did not finish within 350 batches");
}

afterEach(() => vi.useRealTimers());

describe("resumable data deletion", () => {
  it("deletes more than 500 remarks and all snapshot files for one session", async () => {
    vi.useFakeTimers();
    const t = makeT();
    const owner = await user(t, "dev-cleanup-one");
    const other = await user(t, "dev-cleanup-other");
    const sessionId = await session(t, owner);
    const untouched = await session(t, other);
    const storageIds: Id<"_storage">[] = [];
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert("remarks", {
          sessionId, role: "user", kind: "user",
          text: `remark ${i}`, createdAt: Date.now() + i,
        });
      }
      for (let i = 0; i < 45; i++) {
        const storageId = await ctx.storage.store(new Blob([String(i)]));
        storageIds.push(storageId);
        await ctx.db.insert("snapshots", { sessionId, storageId, takenAt: Date.now() });
      }
    });
    const jobId = await t.mutation(api.sidecar.deleteSession, { sessionId });
    expect(await t.run(async (ctx) => ctx.db.get("sessions", sessionId))).toBeNull();
    await drain(t, jobId);
    const counts = await t.run(async (ctx) => ({
      remarks: (await ctx.db.query("remarks").collect()).length,
      snapshots: (await ctx.db.query("snapshots").collect()).length,
      missingFiles: await Promise.all(
        storageIds.map(async (storageId) => (await ctx.storage.get(storageId)) === null),
      ),
    }));
    expect(counts.remarks).toBe(0);
    expect(counts.snapshots).toBe(0);
    expect(counts.missingFiles.every(Boolean)).toBe(true);
    expect(await t.query(api.sidecar.getSession, { sessionId: untouched })).not.toBeNull();
  });

  it("clears every account-owned row, past each old fixed limit", async () => {
    vi.useFakeTimers();
    const t = makeT();
    const owner = await user(t, "dev-cleanup-owner");
    const other = await user(t, "dev-cleanup-survivor");
    await session(t, other);
    await t.run(async (ctx) => {
      for (let i = 0; i < 204; i++) {
        const sessionId = await ctx.db.insert("sessions", {
          userId: owner, title: `session ${i}`, persona: "friend",
          status: "live", startedAt: Date.now() + i,
        });
        for (let j = 0; j < 3; j++) {
          await ctx.db.insert("remarks", {
            sessionId, role: "user", kind: "user",
            text: `session ${i}, remark ${j}`, createdAt: Date.now(),
          });
        }
      }
      for (let i = 0; i < 210; i++) {
        await ctx.db.insert("memories", {
          userId: owner, text: `memory ${i}`, kind: "fact", createdAt: Date.now() + i,
        });
        await ctx.db.insert("topics", {
          userId: owner, title: `topic ${i}`, seed: `seed ${i}`,
          status: (["pending", "used", "dismissed"] as const)[i % 3],
          createdAt: Date.now() + i,
        });
      }
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert("usageEvents", { userId: owner, kind: "chat", at: Date.now() });
        await ctx.db.insert("errorEvents", {
          userId: owner, source: "server", where: "cleanup.test",
          message: `old error ${i}`, at: Date.now(),
        });
        await ctx.db.insert("memories", {
          userId: other, text: `keep ${i}`, kind: "fact", createdAt: Date.now(),
        });
      }
    });
    const result = await t.mutation(api.sidecar.clearMyData, { userId: owner });
    expect(result.jobId).toBeDefined();
    await drain(t, result.jobId);
    expect((await t.query(internal.cleanupTasks.cleanupProgress, { jobId: result.jobId }))?.stage).toBe("done");
    expect(await t.query(api.sidecar.listSessions, { userId: owner })).toEqual([]);
    expect(await t.query(api.sidecar.listMemories, { userId: owner })).toEqual([]);
    expect(await t.run(async (ctx) => ({
      remarks: (await ctx.db.query("remarks").collect()).length,
      snapshots: (await ctx.db.query("snapshots").collect()).length,
      topics: (await ctx.db.query("topics").collect()).length,
      usage: (await ctx.db.query("usageEvents").collect()).length,
      errors: (await ctx.db.query("errorEvents").collect()).length,
    }))).toEqual({ remarks: 0, snapshots: 0, topics: 0, usage: 0, errors: 0 });
    expect(await t.query(api.sidecar.listMemories, { userId: other })).toHaveLength(3);
    expect(await t.query(api.sidecar.listSessions, { userId: other })).toHaveLength(1);
    expect(await t.query(api.users.getByDevice, { deviceId: "dev-cleanup-owner" })).not.toBeNull();
  });

  it("resumes a stalled cleanup and retires stale completed bookkeeping", async () => {
    vi.useFakeTimers();
    const t = makeT();
    const owner = await user(t, "dev-cleanup-stale");
    const sessionId = await session(t, owner);
    await t.mutation(api.sidecar.deleteSession, { sessionId });
    const job = await t.run(async (ctx) => await ctx.db.query("cleanupJobs").first());
    expect(job).not.toBeNull();
    if (!job) return;
    await t.run(async (ctx) => {
      await ctx.db.patch("cleanupJobs", job._id, { updatedAt: Date.now() - 86_400_000 });
      await ctx.db.insert("cleanupJobs", {
        userId: owner, kind: "session", pendingSessionIds: [], stage: "done",
        startedAt: Date.now() - 10 * 86_400_000,
        updatedAt: Date.now() - 9 * 86_400_000,
        attempts: 2,
      });
    });
    expect(await t.mutation(internal.cleanupTasks.resumeStalledCleanups, {})).toBeGreaterThanOrEqual(1);
    await drain(t, job._id);
    expect((await t.query(internal.cleanupTasks.cleanupProgress, { jobId: job._id }))?.stage).toBe("done");
    expect(await t.run(async (ctx) => (await ctx.db.query("cleanupJobs").collect()).length)).toBe(1);
  });
});
