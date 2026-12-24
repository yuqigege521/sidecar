"use node";

import { generateText } from "ai";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { describeError, getChatModel, tryParseJson } from "./llm";
import { assertCanAccessSessionFromAction } from "./authz";
import { rateLimit } from "./rates";
import { relatedMemoryLines } from "./memoryText";
import { trackUsage } from "./usageTrack";
import { reportServerError } from "./errorTrack";
import { withLanguage } from "./lang";
import { inQuietHours, msUntilQuietEnd } from "./quiet";

const TONE: Record<string, string> = {
  friend:
    "你是用户的老朋友式 AI 搭子「Sidecar」：口语、自然、有温度，会开玩笑吐槽。",
  roast: "你是用户的“损友”嘴替：幽默、有梗、点到为止，损但不恶毒。",
  commentator: "你是电竞解说员：节奏快、有画面感、中文口语。",
  coach: "你是嘴硬心软的教练：先损一句，再给一条实在的建议。",
};

const PROACTIVE_RULES = `规则：
- 回复用中文口语，1 到 2 句，最多 70 字，能直接念出来。不要 markdown、不要列表、不要表情符号。
- 像朋友一样自然开口，别用“我记得你说过……”这种模板句，别解释你为什么突然说这个。
- 损但不恶毒；不攻击外貌、身份、地域、家人，不歧视、不羞辱。
- 只输出要说的话本身，不要 JSON、不要引号。`;

async function gatherMemoryLines(
  ctx: ActionCtx,
  userId: Id<"users">,
): Promise<string[]> {
  let localLines: string[] = [];
  try {
    const local: Array<{ text: string }> = await ctx.runQuery(
      internal.memories.listMemoriesInternal,
      { userId, limit: 24 },
    );
    localLines = local.map((item) => item.text);
  } catch {
    // ignore
  }
  let profileLines: string[] = [];
  try {
    const prof = await ctx.runAction(internal.supermemory.profile, {
      namespace: userId,
    });
    profileLines = prof.facts;
  } catch {
    // Supermemory is optional
  }
  return Array.from(new Set([...profileLines, ...localLines])).slice(0, 30);
}

function systemFor(
  persona: string,
  memories: string[],
  lang?: string | null,
): string {
  const tone = TONE[persona] ?? TONE.friend;
  const memoryBlock = memories.length
    ? `\n\n你记得的事（关于用户）：\n${memories.map((line) => `- ${line}`).join("\n")}`
    : "";
  return withLanguage(`${tone}\n${PROACTIVE_RULES}${memoryBlock}`, lang);
}

type WebResult = { title: string; url: string; snippet: string };

function webText(results: WebResult[]): string {
  return results
    .map((item, index) => `[${index + 1}] ${item.title}\n${item.url}\n${item.snippet}`)
    .join("\n");
}

/** Semantic recall from Supermemory for a topic (fails soft). */
async function relatedMemory(
  ctx: ActionCtx,
  namespace: string | undefined,
  query: string,
  existing: string[],
): Promise<string[]> {
  if (!namespace) return [];
  const q = query.trim().slice(0, 200);
  if (q.length < 2) return [];
  try {
    const found: { facts: string[] } = await ctx.runAction(
      internal.supermemory.search,
      { namespace, query: q },
    );
    return relatedMemoryLines(found.facts, existing.join("\n"));
  } catch {
    return [];
  }
}

/** Compact view of the last few chat lines (for continuity without repeating). */
function recentChatLines(
  remarks: Array<{ role: string; text: string }>,
): string[] {
  return remarks
    .filter((remark) => !remark.text.startsWith("⚠️"))
    .slice(-6)
    .map(
      (remark) =>
        `${remark.role === "user" ? "用户" : "你"}：${remark.text.slice(0, 80)}`,
    );
}

/** What the user is doing right now, from the latest screen remark (if any). */
async function latestActivity(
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

/** Last few chat lines of a session, formatted for a prompt. */
async function recentChat(
  ctx: ActionCtx,
  sessionId: Id<"sessions">,
): Promise<string[]> {
  try {
    const remarks: Array<{ role: string; text: string }> = await ctx.runQuery(
      internal.remarks.listRemarksInternal,
      { sessionId, limit: 12 },
    );
    return recentChatLines(remarks);
  } catch {
    return [];
  }
}

/**
 * Ask the model to come up with something to bring up, possibly deciding it
 * needs fresh web info (returns a searchQuery), then phrase the opener.
 */
async function composeProactive(
  ctx: ActionCtx,
  args: {
    persona: string;
    memories: string[];
    hint?: string;
    /** What the user is doing on screen right now (from a recent screenshot). */
    activity?: string | null;
    /** Last few chat lines so the opener can continue the thread. */
    recent?: string[];
    /** User id used as the Supermemory namespace for semantic recall. */
    namespace?: string;
    /** Whose usage row the LLM tokens are booked to (same as the namespace). */
    userId?: Id<"users">;
    /** The user's interface language ("en" → English lines). */
    lang?: string | null;
    model: ReturnType<typeof getChatModel>;
  },
): Promise<{ text: string; usedSearch: boolean; topic: string }> {
  const system = systemFor(args.persona, args.memories, args.lang);
  const memoryLines = args.memories.length
    ? args.memories.map((line) => `- ${line}`).join("\n")
    : "（暂时没有关于用户的记忆）";
  const activityLine = args.activity
    ? `用户此刻屏幕上：${args.activity}（可以顺着这个聊，比如问问战况、难度、喜不喜欢；但别每句都只盯屏幕）\n`
    : "";
  const recentBlock = args.recent?.length
    ? `最近的对话（别重复已经说过的）：\n${args.recent.join("\n")}\n`
    : "";
  const plan = await generateText({
    model: args.model,
    system,
    prompt: `${args.hint ? `（提示：${args.hint}）\n` : ""}（主动找话题）现在用户没说话，你想主动跟他聊一句。根据下面的记忆${args.activity ? "和他此刻在干嘛" : ""}，想一个此刻合适的话题${args.hint ? "" : "（可以关心他提到过的事，顺着他的兴趣聊，或者接着刚才的话题）"}。如果聊这个话题需要最新的网络资讯（例如他喜欢 AI/某个游戏，就可以聊最新动态），在 searchQuery 写一个搜索词；不需要就写 null。\n${activityLine}${recentBlock}你记得的事：\n${memoryLines}\n只输出 JSON：{"topic":"想聊的话题或想说的话","searchQuery":null}`,
  });
  await trackUsage(ctx, {
    userId: args.userId,
    kind: "proactive",
    usage: plan.usage,
  });
  const parsed = tryParseJson(plan.text);
  let topic = "";
  let searchQuery: string | null = null;
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    if (typeof record.topic === "string") topic = record.topic.trim();
    if (typeof record.searchQuery === "string") {
      const trimmed = record.searchQuery.trim();
      if (trimmed && trimmed.toLowerCase() !== "null") searchQuery = trimmed;
    }
  }
  if (!topic) {
    topic = plan.text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```\s*$/, "")
      .trim();
  }

  let usedSearch = false;
  let extra = "";
  if (searchQuery) {
    try {
      const web: { results: WebResult[] } = await ctx.runAction(
        internal.web.search,
        { query: searchQuery, limit: 4 },
      );
      if (web.results.length > 0) {
        usedSearch = true;
        await trackUsage(ctx, { userId: args.userId, kind: "search" });
        extra = `\n\n我刚联网查到这些最新信息：\n${webText(web.results)}`;
      }
    } catch (error) {
      console.log("proactive web search failed:", describeError(error));
    }
  }

  const related = await relatedMemory(ctx, args.namespace, topic, args.memories);
  const relatedBlock = related.length
    ? `\n\n可能相关的旧记忆（自然用上，别硬提）：\n${related
        .map((line) => `- ${line}`)
        .join("\n")}`
    : "";
  const say = await generateText({
    model: args.model,
    system,
    prompt: `（主动开口）现在用你的口吻自然地跟用户开口说一句或两句，围绕这个念头：${topic}${extra}${relatedBlock}
只输出要说的话本身。`,
  });
  await trackUsage(ctx, {
    userId: args.userId,
    kind: "proactive",
    usage: say.usage,
  });
  const text = say.text
    .trim()
    .replace(/^["“]|["”]$/g, "")
    .trim();
  return { text: text || topic, usedSearch, topic };
}

/** Deliver a follow-up topic that was scheduled earlier (e.g. "考试怎么样"). */
export const deliverTopic = internalAction({
  args: { userId: v.id("users"), topicId: v.id("topics") },
  handler: async (ctx, args): Promise<void> => {
    const user = await ctx.runQuery(internal.users.getInternal, {
      userId: args.userId,
    });
    if (!user) return;
    // Respect the user's quiet hours: come back once the night is over.
    const quietFor = msUntilQuietEnd(user, Date.now());
    if (quietFor > 0) {
      await ctx.scheduler.runAfter(quietFor, internal.proactive.deliverTopic, {
        userId: args.userId,
        topicId: args.topicId,
      });
      return;
    }
    const topic = await ctx.runQuery(internal.topics.getTopicInternal, {
      topicId: args.topicId,
    });
    if (!topic || topic.status !== "pending") return;
    if (user.proactiveEnabled === false) {
      await ctx.runMutation(internal.topics.setTopicStatus, {
        topicId: args.topicId,
        status: "dismissed",
      });
      return;
    }
    const session = await ctx.runQuery(
      internal.sessions.getLatestLiveSessionInternal,
      { userId: args.userId },
    );
    if (!session) return;
    try {
      const memories = await gatherMemoryLines(ctx, args.userId);
      const activity = await latestActivity(ctx, session._id);
      const related = await relatedMemory(
        ctx,
        args.userId,
        `${topic.seed} ${topic.title}`,
        memories,
      );
      const system = systemFor(session.persona, memories, user.lang);
      const activityNote = activity ? `\n（你刚看到用户屏幕上：${activity}）` : "";
      const relatedNote = related.length
        ? `\n（可能相关的旧记忆：${related.slice(0, 5).join("；")}）`
        : "";
      const prompt = `（主动回访）用户这会儿没说话。之前你想着要问他一句：${topic.seed}。现在自然地开口问一句（别解释原因，别用模板腔，可以顺带一句自己的近况）。${activityNote}${relatedNote}只输出要说的话本身。`;
      const gen = await generateText({
        model: getChatModel(),
        system,
        prompt,
      });
      await trackUsage(ctx, {
        userId: args.userId,
        sessionId: session._id,
        kind: "proactive",
        usage: gen.usage,
      });
      const cleaned = gen.text
        .trim()
        .replace(/^["“]|["”]$/g, "")
        .trim();
      if (!cleaned) return;
      await ctx.runMutation(internal.remarks.addAgentRemark, {
        sessionId: session._id,
        kind: "proactive",
        text: cleaned,
        tags: ["主动"],
      });
      await ctx.runMutation(internal.topics.setTopicStatus, {
        topicId: args.topicId,
        status: "used",
      });
      await ctx.runMutation(internal.users.markProactive, {
        userId: args.userId,
      });
    } catch (error) {
      await reportServerError(ctx, {
        userId: args.userId,
        where: "proactive.deliverTopic",
        error,
      });
      console.log("deliverTopic failed:", describeError(error));
    }
  },
});

/** Manual trigger: "让它找个话题" button in the UI. */
export const suggestNow = action({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, args): Promise<{ text: string }> => {
    const session = await ctx.runQuery(internal.sessions.getSessionInternal, {
      sessionId: args.sessionId,
    });
    if (!session) throw new Error("找不到这场会话");
    await assertCanAccessSessionFromAction(ctx, session);
    if (session.status !== "live") throw new Error("这场已经结束了");
    const userId = session.userId;
    if (!userId) throw new Error("先登录再让它找话题");
    const userRow = await ctx.runQuery(internal.users.getInternal, { userId });
    await rateLimit(ctx, "suggest", userId);
    await rateLimit(ctx, "llmGlobal");
    try {
      const memories = await gatherMemoryLines(ctx, userId);
      const [activity, recent] = await Promise.all([
        latestActivity(ctx, args.sessionId),
        recentChat(ctx, args.sessionId),
      ]);
      const result = await composeProactive(ctx, {
        persona: session.persona,
        memories,
        activity,
        recent,
        namespace: userId,
        userId,
        lang: userRow?.lang,
        model: getChatModel(),
      });
      await ctx.runMutation(internal.remarks.addAgentRemark, {
        sessionId: args.sessionId,
        kind: "proactive",
        text: result.text,
        tags: result.usedSearch ? ["主动", "联网"] : ["主动"],
      });
      await ctx.runMutation(internal.users.markProactive, { userId });
      return { text: result.text };
    } catch (error) {
      await reportServerError(ctx, {
        userId,
        sessionId: args.sessionId,
        where: "proactive.suggestNow",
        error,
      });
      throw new Error(describeError(error));
    }
  },
});

/**
 * Idle game chat: the user has fresh screen activity (they're playing /
 * watching something) but has gone quiet. Open a natural line about what
 * they're doing — a curious question about the screen, or a fitting remark —
 * instead of waiting for the 30-minute check-in cron.
 */
export const gameChatTick = internalAction({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.runQuery(internal.users.listUsersInternal, {});
    const now = Date.now();
    let delivered = 0;
    for (const user of users) {
      if (delivered >= 3) break;
      if (user.proactiveEnabled === false) continue;
      if (inQuietHours(user, now)) continue;
      // Don't pile onto a recent proactive line.
      if (user.lastProactiveAt && now - user.lastProactiveAt < 8 * 60_000) continue;
      const session = await ctx.runQuery(
        internal.sessions.getLatestLiveSessionInternal,
        { userId: user._id },
      );
      if (!session) continue;
      // They must be actively doing something on screen (fresh activity label).
      const info: { activity: string; takenAt: number } | null =
        await ctx.runQuery(internal.snapshots.latestActivityInfoInternal, {
          sessionId: session._id,
        });
      if (!info || now - info.takenAt > 8 * 60_000) continue;
      // Not in the middle of a conversation.
      const lastUser = await ctx.runQuery(
        internal.remarks.lastUserRemarkAtInternal,
        { sessionId: session._id },
      );
      if (lastUser && now - lastUser < 3 * 60_000) continue;
      // The friend itself hasn't spoken for a while.
      const lastAgent = await ctx.runQuery(
        internal.remarks.lastAgentRemarkAtInternal,
        { sessionId: session._id },
      );
      if (lastAgent && now - lastAgent < 12 * 60_000) continue;
      try {
        const memories = await gatherMemoryLines(ctx, user._id);
        const recent = await recentChat(ctx, session._id);
        const result = await composeProactive(ctx, {
          persona: session.persona,
          memories,
          activity: info.activity,
          recent,
          hint: `用户正在${info.activity}，有一阵没说话了。顺着这个画面自然地开一句：可以问一个关于画面的好奇问题，或者一句应景的话；别重复最近说过的。`,
          namespace: user._id,
          userId: user._id,
          lang: user.lang,
          model: getChatModel(),
        });
        await ctx.runMutation(internal.remarks.addAgentRemark, {
          sessionId: session._id,
          kind: "proactive",
          text: result.text,
          tags: result.usedSearch ? ["主动", "游戏", "联网"] : ["主动", "游戏"],
        });
        await ctx.runMutation(internal.users.markProactive, {
          userId: user._id,
        });
        delivered++;
      } catch (error) {
        await reportServerError(ctx, {
          userId: user._id,
          sessionId: session._id,
          where: "proactive.gameChatTick",
          error,
        });
        console.log("idle game chat failed for user:", describeError(error));
      }
    }
  },
});

/**
 * Cron tick: for users with proactive check-ins on and whose cadence is due,
 * come up with a topic (memory-driven, optionally Firecrawl-backed) and say it.
 */
export const tick = internalAction({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.runQuery(internal.users.listUsersInternal, {});
    const now = Date.now();
    let delivered = 0;
    for (const user of users) {
      if (delivered >= 5) break;
      if (user.proactiveEnabled === false) continue;
      // No unprompted check-ins during the user's night.
      if (inQuietHours(user, now)) continue;
      const cadenceMs = (user.proactiveCadenceMinutes ?? 45) * 60_000;
      if (user.lastProactiveAt && now - user.lastProactiveAt < cadenceMs) continue;
      // Give brand-new users a few minutes to settle in before speaking first.
      if (!user.lastProactiveAt && now - user.createdAt < 5 * 60_000) continue;
      const session = await ctx.runQuery(
        internal.sessions.getLatestLiveSessionInternal,
        { userId: user._id },
      );
      if (!session) continue;
      // Don't butt in while the user is in the middle of a conversation.
      const lastUser = await ctx.runQuery(
        internal.remarks.lastUserRemarkAtInternal,
        { sessionId: session._id },
      );
      if (lastUser && now - lastUser < 3 * 60_000) continue;
      try {
        const memories = await gatherMemoryLines(ctx, user._id);
        const [activity, recent] = await Promise.all([
          latestActivity(ctx, session._id),
          recentChat(ctx, session._id),
        ]);
        const result = await composeProactive(ctx, {
          persona: session.persona,
          memories,
          activity,
          recent,
          namespace: user._id,
          userId: user._id,
          lang: user.lang,
          model: getChatModel(),
        });
        await ctx.runMutation(internal.remarks.addAgentRemark, {
          sessionId: session._id,
          kind: "proactive",
          text: result.text,
          tags: result.usedSearch ? ["主动", "联网"] : ["主动"],
        });
        await ctx.runMutation(internal.users.markProactive, {
          userId: user._id,
        });
        delivered++;
      } catch (error) {
        await reportServerError(ctx, {
          userId: user._id,
          sessionId: session._id,
          where: "proactive.tick",
          error,
        });
        console.log("proactive tick failed for user:", describeError(error));
      }
    }
  },
});
