import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

/** The fields we read from an AI SDK `usage` object (plain or promised). */
export type LlmUsageLike =
  | {
      inputTokens?: number | null;
      outputTokens?: number | null;
      inputTokenDetails?: { cacheReadTokens?: number | null } | null;
    }
  | null
  | undefined;

/**
 * Record one billable call for the personal-center usage page. Meant to be
 * called from the LLM call sites in actions: `generateText(...).usage` is a
 * plain object, `streamText(...).usage` is a promise, both are accepted.
 * Fails soft — a stats row must never break a reply.
 */
export async function trackUsage(
  ctx: ActionCtx,
  args: {
    userId?: Id<"users"> | null;
    sessionId?: Id<"sessions"> | null;
    kind: "chat" | "look" | "proactive" | "greet" | "summary" | "search" | "tts" | "stt";
    usage?: LlmUsageLike | PromiseLike<LlmUsageLike>;
    chars?: number;
  },
): Promise<void> {
  if (!args.userId) return;
  try {
    let usage: LlmUsageLike = args.usage as LlmUsageLike;
    if (
      usage &&
      typeof (usage as PromiseLike<LlmUsageLike>).then === "function"
    ) {
      try {
        usage = await (usage as PromiseLike<LlmUsageLike>);
      } catch {
        usage = undefined;
      }
    }
    const inputTokens = Math.max(0, Math.round(usage?.inputTokens ?? 0));
    const outputTokens = Math.max(0, Math.round(usage?.outputTokens ?? 0));
    const cachedTokens = Math.max(
      0,
      Math.round(usage?.inputTokenDetails?.cacheReadTokens ?? 0),
    );
    await ctx.runMutation(internal.usage.record, {
      userId: args.userId,
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      kind: args.kind,
      inputTokens,
      outputTokens,
      cachedTokens,
      ...(args.chars !== undefined ? { chars: args.chars } : {}),
    });
  } catch (error) {
    console.log("usage record failed:", String(error).slice(0, 200));
  }
}
