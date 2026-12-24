import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";
import type { ActionCtx, MutationCtx } from "./_generated/server";

/**
 * Application-level rate limits for the endpoints that cost money or touch
 * third-party APIs. Per-caller buckets stop one person from hammering a
 * feature; the `*Global` buckets cap total spend across everyone.
 */
export const rateLimiter = new RateLimiter(components.rateLimiter, {
  // Chat turns (LLM call) — per user/session and across everyone.
  ask: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 6 },
  // Screenshot remarks (vision call) — per user/session.
  look: { kind: "token bucket", rate: 15, period: MINUTE, capacity: 6 },
  // "让它找个话题" (LLM + web search).
  suggest: { kind: "token bucket", rate: 6, period: MINUTE, capacity: 2 },
  // Spoken replies (AssemblyAI TTS) — only uncached lines count.
  tts: { kind: "token bucket", rate: 90, period: MINUTE, capacity: 20 },
  // Realtime voice: streaming token mints and one-shot transcriptions.
  voiceToken: { kind: "token bucket", rate: 15, period: MINUTE, capacity: 4 },
  transcribe: { kind: "token bucket", rate: 15, period: MINUTE, capacity: 4 },
  // File uploads (screenshots, voice clips).
  uploads: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 20 },
  // Client error reports — cheap rows, but keep one caller from filling the table.
  errorReports: { kind: "token bucket", rate: 30, period: MINUTE, capacity: 10 },
  // Signing in (device nickname or WorkOS claim).
  logins: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 5 },
  // Opening / creating conversations.
  sessions: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 4 },

  // Global budgets (all callers together) to bound third-party spend.
  llmGlobal: { kind: "token bucket", rate: 90, period: MINUTE, capacity: 30 },
  ttsGlobal: { kind: "token bucket", rate: 240, period: MINUTE, capacity: 60 },
  assemblyGlobal: {
    kind: "token bucket",
    rate: 60,
    period: MINUTE,
    capacity: 20,
  },
  uploadsGlobal: {
    kind: "token bucket",
    rate: 300,
    period: MINUTE,
    capacity: 60,
  },
});

export type LimitName =
  | "ask"
  | "look"
  | "suggest"
  | "tts"
  | "voiceToken"
  | "transcribe"
  | "uploads"
  | "errorReports"
  | "logins"
  | "sessions"
  | "llmGlobal"
  | "ttsGlobal"
  | "assemblyGlobal"
  | "uploadsGlobal";

type RateCtx = MutationCtx | ActionCtx;

/**
 * Consume one unit of a named limit; throw a readable error when it's spent.
 * `key` scopes the bucket to a caller (user, device, session…). Omit it for
 * the shared global budgets.
 */
export async function rateLimit(
  ctx: RateCtx,
  name: LimitName,
  key?: string,
): Promise<void> {
  const status = await rateLimiter.limit(ctx, name, key === undefined ? {} : { key });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil((status.retryAfter ?? 1000) / 1000));
    throw new Error(`操作太频繁了，${seconds} 秒后再试`);
  }
}

/**
 * Who is calling, for bucket keys: the signed-in WorkOS identity when there
 * is one, otherwise a shared "anon" bucket (device-mode users).
 */
export async function callerKey(ctx: RateCtx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  return identity ? `id:${identity.subject}` : "anon";
}
