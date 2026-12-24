// Pure helpers for the personal-center usage stats: token counts → estimated
// cost, and the time windows (last hour / today / last 7 days). No Convex or
// Node APIs, so they can be unit tested.

/** The model the deployment talks to (informational, shown under the cost). */
export const LLM_MODEL_LABEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";

/**
 * USD per million tokens for the LLM above, as listed when the pricing was
 * read (Nebius Token Factory). These are estimates for orientation, not an
 * invoice: the provider's own console is the source of truth.
 */
export const LLM_PRICING = {
  inputPerMillion: 0.3,
  cachedInputPerMillion: 0.006,
  outputPerMillion: 1.2,
} as const;

/**
 * Estimated USD per 1,000 characters of synthesized speech (AssemblyAI TTS).
 * An estimate for orientation only — the provider's bill is the source of
 * truth. Speech-to-text stays counted-not-priced (calls, not minutes).
 */
export const TTS_PRICING = {
  usdPerThousandChars: 0.015,
} as const;

export const USAGE_KINDS = [
  "chat",
  "look",
  "proactive",
  "greet",
  "summary",
  "tts",
  "stt",
  "search",
] as const;

export type UsageKind = (typeof USAGE_KINDS)[number];

/** Kinds that are LLM calls billed per token. */
export function isLlmKind(kind: string): boolean {
  return (
    kind === "chat" ||
    kind === "look" ||
    kind === "proactive" ||
    kind === "greet" ||
    kind === "summary"
  );
}

export type UsageEventLike = {
  kind: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  chars?: number;
  at: number;
};

export type UsageTotals = {
  events: number;
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Estimated USD for the LLM calls in this window (see LLM_PRICING). */
  estCostUsd: number;
  ttsCalls: number;
  ttsChars: number;
  sttCalls: number;
  searches: number;
  /** Estimated USD for synthesized speech in this window (see TTS_PRICING). */
  estTtsCostUsd: number;
  /** estCostUsd + estTtsCostUsd — the headline number in the personal center. */
  estTotalUsd: number;
};

function nonNeg(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, value)
    : 0;
}

/**
 * Estimated USD for one LLM call (or a sum of calls). Cached input tokens are
 * priced lower; they are capped at the total input so a bad report can't go
 * negative.
 */
export function estimateLlmCostUsd(
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const input = nonNeg(inputTokens);
  const cached = Math.min(nonNeg(cachedTokens), input);
  const fresh = input - cached;
  const output = nonNeg(outputTokens);
  const usd =
    (fresh * LLM_PRICING.inputPerMillion +
      cached * LLM_PRICING.cachedInputPerMillion +
      output * LLM_PRICING.outputPerMillion) /
    1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

/** Estimated USD for `chars` characters of synthesized speech. */
export function estimateTtsCostUsd(chars: number): number {
  const c = nonNeg(chars);
  const usd = (c / 1000) * TTS_PRICING.usdPerThousandChars;
  return Math.round(usd * 1e6) / 1e6;
}

export function emptyTotals(): UsageTotals {
  return {
    events: 0,
    llmCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    estCostUsd: 0,
    ttsCalls: 0,
    ttsChars: 0,
    sttCalls: 0,
    searches: 0,
    estTtsCostUsd: 0,
    estTotalUsd: 0,
  };
}

/** Roll a list of events up into one totals block. */
export function summarizeEvents(events: UsageEventLike[]): UsageTotals {
  const totals = emptyTotals();
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  for (const event of events) {
    totals.events += 1;
    if (isLlmKind(event.kind)) {
      totals.llmCalls += 1;
      inputTokens += nonNeg(event.inputTokens);
      outputTokens += nonNeg(event.outputTokens);
      cachedTokens += nonNeg(event.cachedTokens);
    } else if (event.kind === "tts") {
      totals.ttsCalls += 1;
      totals.ttsChars += nonNeg(event.chars);
    } else if (event.kind === "stt") {
      totals.sttCalls += 1;
    } else if (event.kind === "search") {
      totals.searches += 1;
    }
  }
  totals.inputTokens = inputTokens;
  totals.outputTokens = outputTokens;
  totals.cachedTokens = cachedTokens;
  totals.estCostUsd = estimateLlmCostUsd(inputTokens, outputTokens, cachedTokens);
  totals.estTtsCostUsd = estimateTtsCostUsd(totals.ttsChars);
  totals.estTotalUsd =
    Math.round((totals.estCostUsd + totals.estTtsCostUsd) * 1e6) / 1e6;
  return totals;
}

export type LookSpend = {
  /** Screen looks in the rolling hour. */
  looks: number;
  /** Estimated LLM cost of those looks (see estimateLlmCostUsd). */
  estCostUsd: number;
};

/**
 * What the screen looks of the last rolling hour cost (estimated) — the
 * cost-weighted half of the screen-look budget (the count half lives in
 * sidecar.looksInLastHourInternal). Looks that have not reported tokens yet
 * still count as one look, at zero cost.
 */
export function lookSpendInHour(
  events: UsageEventLike[],
  now: number,
): LookSpend {
  const start = now - HOUR_MS;
  let looks = 0;
  let cost = 0;
  for (const event of events) {
    if (event.kind !== "look" || event.at < start) continue;
    looks += 1;
    cost += estimateLlmCostUsd(
      event.inputTokens ?? 0,
      event.outputTokens ?? 0,
      event.cachedTokens ?? 0,
    );
  }
  return { looks, estCostUsd: Math.round(cost * 1e6) / 1e6 };
}

/**
 * UTC timestamp of local midnight for `now`, given `tzOffsetMinutes` = the
 * result of `new Date().getTimezoneOffset()` (minutes to add to local time to
 * get UTC; UTC+1 is -60).
 */
export function dayStartUtc(now: number, tzOffsetMinutes?: number): number {
  const offsetMs =
    typeof tzOffsetMinutes === "number" && Number.isFinite(tzOffsetMinutes)
      ? tzOffsetMinutes * 60_000
      : 0;
  const local = now - offsetMs;
  const localMidnight = Math.floor(local / 86_400_000) * 86_400_000;
  return localMidnight + offsetMs;
}

export type UsageSummary = {
  hour: UsageTotals;
  today: UsageTotals;
  week: UsageTotals;
  /** One row per kind that appeared in the last 7 days (for the breakdown). */
  byKind: Array<{ kind: string } & UsageTotals>;
};

const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 86_400_000;

/** Windows + per-kind breakdown over the last 7 days of events. */
export function summarizeUsage(
  events: UsageEventLike[],
  now: number,
  tzOffsetMinutes?: number,
): UsageSummary {
  const hourStart = now - HOUR_MS;
  const todayStart = dayStartUtc(now, tzOffsetMinutes);
  const weekStart = now - WEEK_MS;
  const week = events.filter((event) => event.at >= weekStart);
  const hour = week.filter((event) => event.at >= hourStart);
  const today = week.filter((event) => event.at >= todayStart);

  const groups = new Map<string, UsageEventLike[]>();
  for (const event of week) {
    const list = groups.get(event.kind);
    if (list) list.push(event);
    else groups.set(event.kind, [event]);
  }
  const byKind = Array.from(groups.entries())
    .map(([kind, list]) => ({ kind, ...summarizeEvents(list) }))
    .sort((a, b) => b.events - a.events);

  return {
    hour: summarizeEvents(hour),
    today: summarizeEvents(today),
    week: summarizeEvents(week),
    byKind,
  };
}
