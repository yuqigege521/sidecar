import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { relatedMemoryLines } from "./memoryText";

/** Context shared by the normal conversation engine and proactive prompts.
 * Each subsystem still owns its own persona/question wording; only the data
 * gathering and optional-failure behaviour belong here.
 */

/** Local facts + Supermemory's profile, merged without duplicate text. */
export async function gatherMemoryLines(
  ctx: ActionCtx,
  userId: Id<"users">,
): Promise<string[]> {
  const [localResult, profileResult] = await Promise.allSettled([
    ctx.runQuery(internal.memories.listMemoriesInternal, {
      userId,
      limit: 24,
    }),
    ctx.runAction(internal.supermemory.profile, { namespace: userId }),
  ]);
  const localLines = localResult.status === "fulfilled"
    ? localResult.value.map((item) => item.text)
    : [];
  const profileLines = profileResult.status === "fulfilled"
    ? profileResult.value.facts
    : [];
  return Array.from(new Set([...profileLines, ...localLines])).slice(0, 30);
}

/** Semantic recall of related old memories, scoped to the actual user. */
export async function relatedMemory(
  ctx: ActionCtx,
  namespace: string | undefined,
  query: string,
  existing: string[],
): Promise<string[]> {
  if (!namespace) return [];
  const term = query.trim().slice(0, 200);
  if (term.length < 2) return [];
  try {
    const found = await ctx.runAction(internal.supermemory.search, {
      namespace,
      query: term,
    });
    return relatedMemoryLines(found.facts, existing.join("\n"));
  } catch {
    // Supermemory remains optional. Search quality degrades, not the whole chat.
    return [];
  }
}

/** Only recent screen activity is useful for the current moment. */
export async function recentSceneTimeline(
  ctx: ActionCtx,
  sessionId: Id<"sessions">,
): Promise<string> {
  try {
    return await ctx.runQuery(internal.snapshots.sceneTimelineInternal, {
      sessionId,
    });
  } catch {
    return "";
  }
}

export async function latestActivity(
  ctx: ActionCtx,
  sessionId: Id<"sessions">,
): Promise<string | null> {
  try {
    return await ctx.runQuery(internal.snapshots.latestActivityInternal, {
      sessionId,
    });
  } catch {
    return null;
  }
}

/** Compact recent conversation, with errors excluded to reduce prompt noise. */
export async function recentChat(
  ctx: ActionCtx,
  sessionId: Id<"sessions">,
): Promise<string[]> {
  try {
    const remarks = await ctx.runQuery(internal.remarks.listRemarksInternal, {
      sessionId,
      limit: 12,
    });
    return remarks
      .filter((remark) => !remark.text.startsWith("⚠️"))
      .slice(-6)
      .map((remark) =>
        `${remark.role === "user" ? "用户" : "你"}：${remark.text.slice(0, 80)}`,
      );
  } catch {
    return [];
  }
}
