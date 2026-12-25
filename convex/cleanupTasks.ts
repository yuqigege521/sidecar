import { v } from "convex/values";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";

// Small writes keep cleanup work well inside a Convex mutation's budget. A
// scheduled job is committed with the request, and a stalled step can be
// resumed by the maintenance cron rather than silently dropping old data.
const TEXT_BATCH = 100;
const FILE_BATCH = 40;

type CleanupJob = Doc<"cleanupJobs">;

/** Enqueue a deletion and schedule its first batch in the same transaction. */
export async function enqueueAndSchedule(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    kind: "session" | "account";
    sessionId?: Id<"sessions">;
  },
): Promise<Id<"cleanupJobs">> {
  const now = Date.now();
  if (args.kind === "account") {
    // Don't let repeated button clicks run concurrent account wipes. The
    // process itself is idempotent, but deduplicating saves storage calls.
    const existing = await ctx.db
      .query("cleanupJobs")
      .withIndex("by_user_created", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(8);
    const running = existing.find(
      (job) => job.kind === "account" && job.stage !== "done",
    );
    if (running) return running._id;
  }
  const jobId = await ctx.db.insert("cleanupJobs", {
    userId: args.userId,
    kind: args.kind,
    pendingSessionIds: args.sessionId ? [args.sessionId] : [],
    stage: "sessions",
    startedAt: now,
    updatedAt: now,
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
    jobId,
  });
  return jobId;
}

async function queryOne<T>(
  ctx: MutationCtx,
  table: "remarks" | "snapshots",
  sessionId: Id<"sessions">,
  limit: number,
) {
  return (await ctx.db
    .query(table)
    .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
    .take(limit)) as T[];
}

async function processSessionBatch(
  ctx: MutationCtx,
  job: CleanupJob,
  sessionId: Id<"sessions">,
): Promise<boolean> {
  const snapshotIds = await queryOne<Doc<"snapshots">>(
    ctx,
    "snapshots",
    sessionId,
    FILE_BATCH,
  );
  for (const snapshot of snapshotIds) {
    try {
      await ctx.storage.delete(snapshot.storageId);
    } catch {
      // The file may have expired, or a repeated cleanup may already have
      // removed it. The row must still be deleted in either case.
    }
    await ctx.db.delete("snapshots", snapshot._id);
  }
  const remarks = await queryOne<Doc<"remarks">>(
    ctx,
    "remarks",
    sessionId,
    TEXT_BATCH,
  );
  for (const remark of remarks) await ctx.db.delete("remarks", remark._id);
  // Check in this same batch rather than scheduling an empty follow-up call.
  // Small conversations would otherwise cost two mutations each (and a large
  // account cleanup would spend most requests merely re-reading empty tables).
  const [moreSnapshots, moreRemarks] = await Promise.all([
    queryOne<Doc<"snapshots">>(ctx, "snapshots", sessionId, 1),
    queryOne<Doc<"remarks">>(ctx, "remarks", sessionId, 1),
  ]);
  if (moreSnapshots.length === 0 && moreRemarks.length === 0) {
    const pending = job.pendingSessionIds.filter((id) => id !== sessionId);
    await ctx.db.patch("cleanupJobs", job._id, {
      pendingSessionIds: pending,
      stage: pending.length === 0 && job.kind === "session" ? "other" : "sessions",
      updatedAt: Date.now(),
    });
  } else {
    await ctx.db.patch("cleanupJobs", job._id, { updatedAt: Date.now() });
  }
  await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
    jobId: job._id,
  });
  return false;
}

async function claimNextAccountSessions(
  ctx: MutationCtx,
  job: CleanupJob,
): Promise<boolean> {
  // Start by hiding a small batch of sessions. This immediately stops new
  // replies from being scheduled into a conversation the user asked to wipe.
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_user_startedAt", (q) => q.eq("userId", job.userId))
    .order("asc")
    .take(40);
  if (sessions.length === 0) {
    await ctx.db.patch("cleanupJobs", job._id, { stage: "other", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
      jobId: job._id,
    });
    return true;
  }
  const ids = sessions.map((session) => session._id);
  for (const session of sessions) await ctx.db.delete("sessions", session._id);
  await ctx.db.patch("cleanupJobs", job._id, {
    pendingSessionIds: [...job.pendingSessionIds, ...ids],
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
    jobId: job._id,
  });
  return false;
}

/** Delete a bounded slice of account-owned tables, or mark the job completed. */
async function processSideEffects(
  ctx: MutationCtx,
  job: CleanupJob,
) {
  if (job.kind === "session") {
    await ctx.db.patch("cleanupJobs", job._id, { stage: "done", updatedAt: Date.now() });
    return;
  }
  const memoryRows = await ctx.db
    .query("memories")
    .withIndex("by_user", (q) => q.eq("userId", job.userId))
    .order("asc")
    .take(TEXT_BATCH);
  for (const memory of memoryRows) {
    await ctx.db.delete("memories", memory._id);
    await ctx.scheduler.runAfter(0, internal.supermemory.forget, {
      namespace: job.userId,
      ...(memory.supermemoryId
        ? { documentId: memory.supermemoryId }
        : { query: memory.text }),
    });
  }
  for (const status of ["pending", "used", "dismissed"] as const) {
    const topics = await ctx.db
      .query("topics")
      .withIndex("by_user_status", (q) =>
        q.eq("userId", job.userId).eq("status", status),
      )
      .order("asc")
      .take(TEXT_BATCH);
    for (const topic of topics) await ctx.db.delete("topics", topic._id);
  }
  // Wipe an account also wipes its usage ledger and error history. These are
  // deliberately retained when deleting only one conversation.
  for (const table of ["usageEvents", "errorEvents"] as const) {
    const records = await ctx.db
      .query(table)
      .withIndex("by_user_at", (q) => q.eq("userId", job.userId))
      .order("asc")
      .take(TEXT_BATCH);
    for (const record of records) await ctx.db.delete(table, record._id);
  }
  const anyLeft =
    memoryRows.length > 0 ||
    (await ctx.db
      .query("topics")
      .withIndex("by_user_status", (q) => q.eq("userId", job.userId))
      .first()) !== null ||
    (await ctx.db
      .query("usageEvents")
      .withIndex("by_user_at", (q) => q.eq("userId", job.userId))
      .first()) !== null ||
    (await ctx.db
      .query("errorEvents")
      .withIndex("by_user_at", (q) => q.eq("userId", job.userId))
      .first()) !== null;
  if (anyLeft) {
    await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
      jobId: job._id,
    });
  } else {
    await ctx.db.patch("cleanupJobs", job._id, { stage: "done", updatedAt: Date.now() });
  }
}

export const processCleanup = internalMutation({
  args: { jobId: v.id("cleanupJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get("cleanupJobs", args.jobId);
    if (!job || job.stage === "done") return;
    await ctx.db.patch("cleanupJobs", job._id, {
      attempts: job.attempts + 1,
      updatedAt: Date.now(),
    });
    const current = await ctx.db.get("cleanupJobs", args.jobId);
    if (!current) return;
    if (current.stage === "other") {
      await processSideEffects(ctx, current);
      return;
    }
    const sessionId = current.pendingSessionIds[0];
    if (sessionId) {
      await processSessionBatch(ctx, current, sessionId);
      return;
    }
    if (current.kind === "session") {
      await ctx.db.patch("cleanupJobs", current._id, { stage: "other", updatedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
        jobId: current._id,
      });
    } else {
      await claimNextAccountSessions(ctx, current);
    }
  },
});

/** Public query used by UI/tests to know a request has actually finished. */
export const cleanupProgress = internalQuery({
  args: { jobId: v.id("cleanupJobs") },
  handler: async (ctx, args) => await ctx.db.get("cleanupJobs", args.jobId),
});

/** Recovery after an interrupted action: durable jobs can never be forgotten. */
export const resumeStalledCleanups = internalMutation({
  args: {},
  handler: async (ctx) => {
    const candidates = await ctx.db.query("cleanupJobs").order("asc").take(100);
    const cutoff = Date.now() - 5 * 60_000;
    let resumed = 0;
    for (const job of candidates) {
      if (job.stage === "done") {
        // Don't let completed bookkeeping records grow forever either.
        if (job.updatedAt < Date.now() - 7 * 86_400_000) {
          await ctx.db.delete("cleanupJobs", job._id);
        }
        continue;
      }
      if (job.updatedAt > cutoff) continue;
      await ctx.scheduler.runAfter(0, internal.cleanupTasks.processCleanup, {
        jobId: job._id,
      });
      resumed++;
    }
    return resumed;
  },
});
