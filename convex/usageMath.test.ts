import { describe, expect, it } from "vitest";
import {
  TTS_PRICING,
  dayStartUtc,
  estimateLlmCostUsd,
  estimateTtsCostUsd,
  isLlmKind,
  lookSpendInHour,
  summarizeEvents,
  summarizeUsage,
  type UsageEventLike,
} from "./usageMath";

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0); // 2026-12-24 12:00 UTC

describe("estimateLlmCostUsd", () => {
  it("prices fresh input, cached input and output separately", () => {
    // 1M input (none cached) → $0.30; 1M output → $1.20.
    expect(estimateLlmCostUsd(1_000_000, 1_000_000, 0)).toBeCloseTo(1.5, 6);
    // 1M cached input → $0.006.
    expect(estimateLlmCostUsd(1_000_000, 0, 1_000_000)).toBeCloseTo(0.006, 6);
    // Mixed: 400k fresh + 100k cached + 50k output.
    expect(estimateLlmCostUsd(500_000, 50_000, 100_000)).toBeCloseTo(
      0.4 * 0.3 + 0.1 * 0.006 + 0.05 * 1.2,
      6,
    );
  });

  it("ignores negatives, NaN and cached > input", () => {
    expect(estimateLlmCostUsd(-5, -5, -5)).toBe(0);
    expect(estimateLlmCostUsd(NaN, 0)).toBe(0);
    // cached tokens beyond the input are capped (no negative cost).
    expect(estimateLlmCostUsd(1000, 0, 999_999)).toBeGreaterThan(0);
    expect(estimateLlmCostUsd(0, 0, 999_999)).toBe(0);
  });
});

describe("summarizeEvents", () => {
  const events: UsageEventLike[] = [
    { kind: "chat", inputTokens: 2000, outputTokens: 300, cachedTokens: 500, at: NOW - 1000 },
    { kind: "look", inputTokens: 2500, outputTokens: 60, at: NOW - 2000 },
    { kind: "look", inputTokens: 2600, outputTokens: 70, at: NOW - 3000 },
    { kind: "tts", chars: 42, at: NOW - 1500 },
    { kind: "tts", chars: 18, at: NOW - 1500 },
    { kind: "stt", at: NOW - 1500 },
    { kind: "search", at: NOW - 1500 },
  ];

  it("rolls counts and tokens into one block", () => {
    const totals = summarizeEvents(events);
    expect(totals.events).toBe(7);
    expect(totals.llmCalls).toBe(3); // chat + 2 looks
    expect(totals.inputTokens).toBe(2000 + 2500 + 2600);
    expect(totals.outputTokens).toBe(300 + 60 + 70);
    expect(totals.cachedTokens).toBe(500);
    expect(totals.ttsCalls).toBe(2);
    expect(totals.ttsChars).toBe(60);
    expect(totals.sttCalls).toBe(1);
    expect(totals.searches).toBe(1);
    expect(totals.estCostUsd).toBeCloseTo(
      estimateLlmCostUsd(2000 +2500+2600, 300+60+70, 500),
      6,
    );
  });

  it("is all zeros for no events", () => {
    expect(summarizeEvents([])).toEqual({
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
    });
  });

  it("classifies LLM kinds", () => {
    for (const kind of ["chat", "look", "proactive", "greet", "summary"]) {
      expect(isLlmKind(kind)).toBe(true);
    }
    for (const kind of ["tts", "stt", "search", "whatever"]) {
      expect(isLlmKind(kind)).toBe(false);
    }
  });
});

describe("estimateTtsCostUsd", () => {
  it("prices synthesized characters per 1,000 chars", () => {
    expect(estimateTtsCostUsd(1000)).toBeCloseTo(TTS_PRICING.usdPerThousandChars, 6);
    expect(estimateTtsCostUsd(2500)).toBeCloseTo(2.5 * TTS_PRICING.usdPerThousandChars, 6);
    expect(estimateTtsCostUsd(0)).toBe(0);
    expect(estimateTtsCostUsd(-10)).toBe(0);
    expect(estimateTtsCostUsd(NaN)).toBe(0);
  });

  it("summarizeEvents adds the TTS estimate to estTotalUsd", () => {
    const totals = summarizeEvents([
      { kind: "chat", inputTokens: 1000, outputTokens: 500, at: NOW },
      { kind: "tts", chars: 2000, at: NOW },
    ]);
    const llm = estimateLlmCostUsd(1000, 500, 0);
    const tts = estimateTtsCostUsd(2000);
    expect(totals.estCostUsd).toBeCloseTo(llm, 6);
    expect(totals.estTtsCostUsd).toBeCloseTo(tts, 6);
    expect(totals.estTotalUsd).toBeCloseTo(llm + tts, 6);
  });
});

describe("lookSpendInHour", () => {
  const look = (at: number, inputTokens = 2500, outputTokens = 60): UsageEventLike => ({
    kind: "look",
    inputTokens,
    outputTokens,
    at,
  });

  it("sums the estimated LLM cost of looks in the rolling hour only", () => {
    const spend = lookSpendInHour(
      [
        look(NOW - 10 * 60_000),
        look(NOW - 30 * 60_000, 3000, 80),
        look(NOW - 61 * 60_000), // outside the hour
        { kind: "chat", inputTokens: 9999, outputTokens: 999, at: NOW }, // other kind
      ],
      NOW,
    );
    expect(spend.looks).toBe(2);
    expect(spend.estCostUsd).toBeCloseTo(
      estimateLlmCostUsd(2500, 60, 0) + estimateLlmCostUsd(3000, 80, 0),
      6,
    );
  });

  it("counts looks without token data at zero cost and is empty-safe", () => {
    expect(
      lookSpendInHour([{ kind: "look", at: NOW - 1000 }], NOW),
    ).toEqual({ looks: 1, estCostUsd: 0 });
    expect(lookSpendInHour([], NOW)).toEqual({ looks: 0, estCostUsd: 0 });
  });
});

describe("dayStartUtc", () => {
  it("is midnight UTC when there is no tz offset", () => {
    expect(dayStartUtc(NOW)).toBe(Date.UTC(2026, 11, 24, 0, 0, 0));
  });

  it("respects a positive local offset (UTC+1 → getTimezoneOffset() = -60)", () => {
    // 2026-12-24 12:00 UTC is 13:00 local → local midnight was 23:00 UTC the day before.
    expect(dayStartUtc(NOW, -60)).toBe(Date.UTC(2026, 11, 23, 23, 0, 0));
  });

  it("respects a negative local offset (UTC-5 → getTimezoneOffset() = 300)", () => {
    // 12:00 UTC is 07:00 local → local midnight was 05:00 UTC today.
    expect(dayStartUtc(NOW, 300)).toBe(Date.UTC(2026, 11, 24, 5, 0, 0));
  });

  it("ignores junk offsets", () => {
    expect(dayStartUtc(NOW, NaN)).toBe(Date.UTC(2026, 11, 24, 0, 0, 0));
    expect(dayStartUtc(NOW, undefined)).toBe(Date.UTC(2026, 11, 24, 0, 0, 0));
  });
});

describe("summarizeUsage", () => {
  const events: UsageEventLike[] = [
    // 10 minutes ago — inside the hour, today
    { kind: "chat", inputTokens: 1000, outputTokens: 100, at: NOW - 10 * 60_000 },
    { kind: "look", inputTokens: 2000, outputTokens: 50, at: NOW - 20 * 60_000 },
    // 3 hours ago — today
    { kind: "look", inputTokens: 2000, outputTokens: 50, at: NOW - 3 * 3_600_000 },
    // 2 days ago — this week only
    { kind: "tts", chars: 100, at: NOW - 2 * 86_400_000 },
    // 8 days ago — outside every window
    { kind: "chat", inputTokens: 9999, outputTokens: 999, at: NOW - 8 * 86_400_000 },
  ];

  it("splits events into hour / today / week windows", () => {
    const summary = summarizeUsage(events, NOW, 0);
    expect(summary.hour.events).toBe(2);
    expect(summary.hour.inputTokens).toBe(3000);
    expect(summary.today.events).toBe(3);
    expect(summary.week.events).toBe(4);
    // The 8-day-old event is in no window and no breakdown.
    expect(summary.week.inputTokens).toBe(5000);
  });

  it("breaks the week down by kind, biggest first", () => {
    const summary = summarizeUsage(events, NOW, 0);
    const looks = summary.byKind.find((row) => row.kind === "look");
    const chats = summary.byKind.find((row) => row.kind === "chat");
    const tts = summary.byKind.find((row) => row.kind === "tts");
    expect(looks?.events).toBe(2);
    expect(looks?.inputTokens).toBe(4000);
    expect(chats?.events).toBe(1); // the 8-day-old chat is not counted
    expect(tts?.ttsChars).toBe(100);
    expect(summary.byKind[0].events).toBeGreaterThanOrEqual(
      summary.byKind[summary.byKind.length - 1].events,
    );
  });

  it("uses the local day for 'today'", () => {
    // UTC+1: at 12:00 UTC it is 13:00 local; an event at 23:30 UTC yesterday
    // is 00:30 local today, so it counts as today.
    const early = { kind: "chat", inputTokens: 10, outputTokens: 1, at: NOW - 12.5 * 3_600_000 };
    const utc = summarizeUsage([early], NOW, 0);
    const plusOne = summarizeUsage([early], NOW, -60);
    expect(utc.today.events).toBe(0);
    expect(plusOne.today.events).toBe(1);
  });

  it("is empty-safe", () => {
    const summary = summarizeUsage([], NOW, 0);
    expect(summary.hour.events).toBe(0);
    expect(summary.week.estCostUsd).toBe(0);
    expect(summary.byKind).toEqual([]);
  });
});
