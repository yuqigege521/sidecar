// Public entry actions of the conversation: the client posts a screenshot (`look`)
// or a message (`ask`); both check access + rate limits + budget and schedule
// the model work in `ai.ts`.
//
// Everything else that used to live here moved into focused modules —
// sessions.ts, remarks.ts, snapshots.ts, memories.ts, topics.ts — and is
// re-exported below, so `api.sidecar.*` and `internal.sidecar.*` paths stay
// stable for the app and for other functions.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  action,
} from "./_generated/server";
import { assertCanAccessSessionFromAction } from "./authz";
import { rateLimit } from "./rates";
import { LOOK_BUDGET_PER_HOUR, LOOK_BUDGET_USD_PER_HOUR } from "./lookBudget";
import type { Id } from "./_generated/dataModel";

/**
 * Public action: the client uploaded a screenshot; store it and schedule the
 * agent's spoken remark. Returns the snapshot id (null when the hourly look
 * budget is spent) immediately.
 */
export const look = action({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    displayId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ snapshotId: Id<"snapshots"> | null; overBudget: boolean }> => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    await assertCanAccessSessionFromAction(ctx, session);
    if (session.status !== "live") throw new Error("这场已经结束了");
    await rateLimit(ctx, "look", session.userId ?? session._id);
    await rateLimit(ctx, "llmGlobal");
    const used: number = await ctx.runQuery(
      internal.snapshots.looksInLastHourInternal,
      { sessionId: args.sessionId },
    );
    // The second half of the budget: estimated LLM spend of this user's looks
    // in the rolling hour (a look that also does a web-search rewrite costs a
    // multiple of a plain one).
    const spend = session.userId
      ? await ctx.runQuery(internal.usage.lookSpendInternal, {
          userId: session.userId,
        })
      : null;
    const overCount = used >= LOOK_BUDGET_PER_HOUR;
    const overCost =
      spend !== null && spend.estCostUsd >= LOOK_BUDGET_USD_PER_HOUR;
    if (overCount || overCost) {
      // Up to budget for this hour: drop the frame and clean up the upload.
      try {
        await ctx.storage.delete(args.storageId);
      } catch {
        // the blob may already be gone
      }
      return { snapshotId: null, overBudget: true };
    }
    const snapshotId: Id<"snapshots"> = await ctx.runMutation(
      internal.snapshots.recordSnapshot,
      {
        sessionId: args.sessionId,
        storageId: args.storageId,
        note: args.note,
        displayId: args.displayId,
      },
    );
    await ctx.scheduler.runAfter(0, internal.ai.reactToSnapshot, {
      sessionId: args.sessionId,
      snapshotId,
    });
    return { snapshotId, overBudget: false };
  },
});

/** Record what the user said and schedule the agent's reply. */
export const ask = action({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
    spoken: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<void> => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    await assertCanAccessSessionFromAction(ctx, session);
    if (session.status !== "live") throw new Error("这场已经结束了");
    const text = args.text.trim();
    if (!text) throw new Error("没有听到内容");
    await rateLimit(ctx, "ask", session.userId ?? session._id);
    await rateLimit(ctx, "llmGlobal");
    await ctx.runMutation(internal.remarks.addUserRemark, {
      sessionId: args.sessionId,
      text,
    });
    await ctx.scheduler.runAfter(0, internal.ai.replyToUser, {
      sessionId: args.sessionId,
      text,
      spoken: args.spoken,
    });
  },
});

export {
  startSession,
  ensureSession,
  endSession,
  generateUploadUrl,
  getSessionInternal,
  getLatestLiveSessionInternal,
  setPersona,
  renameSession,
  deleteSession,
  clearMyData,
  listSessions,
  getSession,
} from "./sessions";

export {
  listRemarksInternal,
  lastAgentRemarkAtInternal,
  lastUserRemarkAtInternal,
  regenerateLastReply,
  addUserRemark,
  addAgentRemark,
  updateAgentRemark,
  deleteAgentRemark,
  latestRemark,
  listRemarks,
  searchAllRemarks,
  findRemarks,
} from "./remarks";

export {
  recordSnapshot,
  setSnapshotActivity,
  latestActivityInternal,
  latestActivityInfoInternal,
  getSnapshotInternal,
  recentSnapshotsInternal,
  latestSnapshotIdInternal,
  looksInLastHourInternal,
  listSnapshots,
} from "./snapshots";

export {
  saveMemories,
  setMemorySupermemoryId,
  listMemoriesInternal,
  listMemories,
  deleteMemory,
  updateMemory,
  addMemory,
} from "./memories";

export {
  createTopic,
  getTopicInternal,
  setTopicStatus,
  listPendingTopicsInternal,
} from "./topics";
