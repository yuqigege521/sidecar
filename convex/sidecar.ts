// Public entry actions of the conversation: the client posts a screenshot (`look`)
// or a message (`ask`); both check access + rate limits + budget and schedule
// the model work in `ai.ts`.
//
// Everything else that used to live here moved into focused modules —
// sessions.ts, remarks.ts, snapshots.ts, memories.ts, topics.ts — and is
// re-exported below, so `api.sidecar.*` and `internal.sidecar.*` paths stay
// stable for the app and for other functions.

import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import {
  action,
  type ActionCtx,
} from "./_generated/server";
import { assertCanAccessSessionFromAction } from "./authz";
import { rateLimit } from "./rates";
import { LOOK_BUDGET_PER_HOUR, LOOK_BUDGET_USD_PER_HOUR } from "./lookBudget";
import type { Id } from "./_generated/dataModel";
import { allowsAutonomousSpeech, attentionVersion, parseAttentionDirective } from "./attention";

async function lookBudgetExceeded(ctx: ActionCtx, session: { _id: Id<"sessions">; userId?: Id<"users"> }): Promise<boolean> {
  const used: number = await ctx.runQuery(internal.snapshots.looksInLastHourInternal, {
    sessionId: session._id,
  });
  const spend = session.userId
    ? await ctx.runQuery(internal.usage.lookSpendInternal, { userId: session.userId })
    : null;
  return used >= LOOK_BUDGET_PER_HOUR
    || (spend !== null && spend.estCostUsd >= LOOK_BUDGET_USD_PER_HOUR);
}

/**
 * Public action: the client uploaded a screenshot; store it and schedule the
 * agent's spoken remark. Returns the snapshot id (null when the hourly look
 * budget is spent) immediately.
 */
export const prepareLook = action({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args): Promise<{ allowed: boolean; overBudget: boolean; reservationAt?: number; suppressed?: boolean }> => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, { sessionId: args.sessionId });
    if (!session || session.status !== "live") return { allowed: false, overBudget: false };
    await assertCanAccessSessionFromAction(ctx, session);
    const owner = session.userId
      ? await ctx.runQuery(internal.users.getInternal, { userId: session.userId })
      : null;
    if (owner && !allowsAutonomousSpeech(owner, Date.now())) {
      return { allowed: false, overBudget: false, suppressed: true };
    }
    if (await lookBudgetExceeded(ctx, session)) return { allowed: false, overBudget: true };
    const reservation = owner
      ? await ctx.runMutation(internal.engagement.claimProactive, {
          userId: owner._id,
          expectedVersion: attentionVersion(owner),
          visual: true,
        })
      : { claimed: true, at: Date.now() };
    return { allowed: reservation.claimed, overBudget: false, ...(reservation.claimed ? { reservationAt: reservation.at } : {}) };
  },
});

export const look = action({
  args: {
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    previousStorageId: v.optional(v.id("_storage")),
    capturedAt: v.optional(v.number()),
    previousCapturedAt: v.optional(v.number()),
    reservationAt: v.optional(v.number()),
    displayId: v.optional(v.string()),
    note: v.optional(v.string()),
    // Absence means automatic for backward compatibility; explicit requests
    // from buttons/hotkeys pass false and may run even during quiet mode.
    auto: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ snapshotId: Id<"snapshots"> | null; overBudget: boolean; suppressed?: boolean }> => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    await assertCanAccessSessionFromAction(ctx, session);
    if (session.status !== "live") throw new Error("这场已经结束了");
    const previousStorageId = args.previousStorageId === args.storageId ? undefined : args.previousStorageId;
    const discardUploads = async () => {
      for (const id of [previousStorageId, args.storageId]) {
        if (!id) continue;
        try { await ctx.storage.delete(id); } catch { /* idempotent cleanup */ }
      }
    };
    const owner = session.userId
      ? await ctx.runQuery(internal.users.getInternal, { userId: session.userId })
      : null;
    if (args.auto !== false) {
      let allowed = allowsAutonomousSpeech(owner, Date.now());
      if (allowed && owner) {
        allowed = (await ctx.runMutation(internal.engagement.claimProactive, {
          userId: owner._id,
          expectedVersion: attentionVersion(owner),
          visual: true,
          ...(args.reservationAt !== undefined ? { reservationAt: args.reservationAt } : {}),
        })).claimed;
      }
      if (!allowed) {
        await discardUploads();
        return { snapshotId: null, overBudget: false, suppressed: true };
      }
    }
    await rateLimit(ctx, "look", session.userId ?? session._id);
    await rateLimit(ctx, "llmGlobal");
    if (await lookBudgetExceeded(ctx, session)) {
      // Up to budget for this hour: drop the frame and clean up the upload.
      await discardUploads();
      return { snapshotId: null, overBudget: true };
    }
    const snapshotId: Id<"snapshots"> = await ctx.runMutation(internal.snapshots.recordSnapshotPair, {
      sessionId: args.sessionId,
      storageId: args.storageId,
      previousStorageId,
      previousCapturedAt: args.previousCapturedAt,
      capturedAt: args.capturedAt,
      note: args.note,
      displayId: args.displayId,
    });
    await ctx.scheduler.runAfter(0, internal.ai.reactToSnapshot, {
      sessionId: args.sessionId,
      snapshotId,
      auto: args.auto !== false,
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
    // Opaque idempotency key. It is scoped to this session and contains no
    // transcript; the conversation record is still the only stored user text.
    clientRequestId: v.optional(v.string()),
    visualIntent: v.optional(v.boolean()),
    framePair: v.optional(v.object({
      previousStorageId: v.optional(v.id("_storage")),
      storageId: v.id("_storage"),
      previousCapturedAt: v.optional(v.number()),
      capturedAt: v.optional(v.number()),
    })),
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
    const directive = parseAttentionDirective(text);
    if (directive && !session.userId) throw new Error("请先创建用户，再设置安静模式");
    await rateLimit(ctx, "ask", session.userId ?? session._id);
    if (directive && session.userId) {
      await ctx.runMutation(api.users.setAttention, {
        userId: session.userId,
        mode: directive === "quiet" ? "respond_only" : "normal",
      });
      const owner = await ctx.runQuery(internal.users.getInternal, { userId: session.userId });
      const en = owner?.lang === "en";
      await ctx.runMutation(internal.remarks.addUserRemark, { sessionId: args.sessionId, text });
      await ctx.runMutation(internal.remarks.addAgentRemark, {
        sessionId: args.sessionId,
        kind: "control",
        text: directive === "quiet"
          ? en ? "Quiet mode is on. I'll only respond when you ask." : "已开启安静模式：只在你主动问时回应。"
          : en ? "Proactive companionship is back on." : "好了，继续主动陪你。",
        tags: ["control"],
      });
      return;
    }
    await rateLimit(ctx, "llmGlobal");
    // A repeated delivery of this same input returns null before it can claim
    // another frame, user line or model call. The Convex mutation is atomic.
    const userMessageId = await ctx.runMutation(internal.users.markUserMessage, {
      sessionId: args.sessionId,
      text,
      ...(args.clientRequestId ? { clientRequestId: args.clientRequestId } : {}),
    });
    if (!userMessageId) return;
    let requestedSnapshotId: Id<"snapshots"> | undefined;
    if (args.framePair) {
      const pair = args.framePair;
      try {
        requestedSnapshotId = await ctx.runMutation(internal.snapshots.recordSnapshotPair, {
          sessionId: args.sessionId,
          storageId: pair.storageId,
          previousStorageId: pair.previousStorageId,
          previousCapturedAt: pair.previousCapturedAt,
          capturedAt: pair.capturedAt,
        });
      } catch (error) {
        for (const storageId of [pair.previousStorageId, pair.storageId]) {
          if (!storageId) continue;
          try { await ctx.storage.delete(storageId); } catch { /* already deleted */ }
        }
        throw error;
      }
    }
    // The user line is already durable. Bind the selected frames before the
    // model is admitted so neither images nor a second user line can race it.
    await ctx.scheduler.runAfter(0, internal.ai.replyToUser, {
      sessionId: args.sessionId,
      userMessageId,
      text,
      recordUser: false,
      spoken: args.spoken,
      ...(requestedSnapshotId ? { snapshotId: requestedSnapshotId } : {}),
      ...(args.visualIntent ? { visualIntent: true } : {}),
    });
  },
});

export {
  startSession,
  ensureSession,
  endSession,
  generateUploadUrl,
  discardUploads,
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
  recordSnapshotPair,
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
