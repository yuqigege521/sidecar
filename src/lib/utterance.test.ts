import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isLoneFiller,
  joinTurnTexts,
  TurnAggregator,
} from "./utterance";

function create(overrides: Partial<ConstructorParameters<typeof TurnAggregator>[0]> = {}) {
  const sent: string[] = [];
  const changes: { text: string; waiting: boolean }[] = [];
  const ignored: { kind: "filler" | "echo"; pending: string }[] = [];
  const aggregator = new TurnAggregator({
    delayMs: 1800,
    isEcho: () => false,
    onReady: (text) => sent.push(text),
    onChange: (text, waiting) => changes.push({ text, waiting }),
    onIgnored: (kind, pending) => ignored.push({ kind, pending }),
    ...overrides,
  });
  return { aggregator, sent, changes, ignored };
}

describe("voice fillers and text joining", () => {
  it("recognizes isolated filler noises, including punctuation, but not responses", () => {
    for (const text of ["嗯", "嗯。", "嗯嗯", "嗯哼", "呃", "额", "hmm", "uh!"]) {
      expect(isLoneFiller(text)).toBe(true);
    }
    for (const text of ["好", "是的", "可以", "我想问", "不对", "嗯，我想问"]) {
      expect(isLoneFiller(text)).toBe(false);
    }
  });

  it("joins fragments without doubling spaces or losing wording", () => {
    expect(joinTurnTexts([" 我想知道 AI 的新闻 ", "都有哪些呢？"])).toBe(
      "我想知道 AI 的新闻 都有哪些呢？",
    );
  });
});

describe("TurnAggregator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for a quiet window rather than replying to the first final", () => {
    const { aggregator, sent } = create();
    aggregator.accept({ order: 0, text: "我想问个问题", final: true });
    vi.advanceTimersByTime(1799);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(["我想问个问题"]);
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(1);
  });

  it("merges a continuation across a short pause into one question", () => {
    const { aggregator, sent } = create();
    aggregator.accept({ order: 0, text: "我想知道关于 AI 的新闻", final: true });
    vi.advanceTimersByTime(800);
    aggregator.accept({ order: 1, text: "都有哪些呢？", final: false });
    vi.advanceTimersByTime(2000);
    expect(sent).toEqual([]);
    aggregator.accept({ order: 1, text: "都有哪些呢？", final: true });
    vi.advanceTimersByTime(1800);
    expect(sent).toEqual(["我想知道关于 AI 的新闻 都有哪些呢？"]);
  });

  it("replaces the partial of a turn rather than appending it twice", () => {
    const { aggregator, sent } = create();
    aggregator.accept({ order: 0, text: "我想", final: false });
    aggregator.accept({ order: 0, text: "我想知道", final: false });
    aggregator.accept({ order: 0, text: "我想知道最近的新闻", final: true });
    vi.runAllTimers();
    expect(sent).toEqual(["我想知道最近的新闻"]);
  });

  it("filters only a short response with weak final word evidence", () => {
    const { aggregator, sent } = create();
    expect(aggregator.accept({
      order: 0, text: "是。", final: true,
      words: [{ text: "是。", start: 0, end: 180, confidence: 0.2 }],
    })).toBe("filler");
    expect(aggregator.accept({
      order: 1, text: "是的。", final: true,
      words: [{ text: "是的。", start: 0, end: 240, confidence: 0.94 }],
    })).toBe("speech");
    vi.runAllTimers();
    expect(sent).toEqual(["是的。"]);
  });

  it("keeps short sentences, untimed real replies and incomplete evidence", () => {
    const { aggregator, sent } = create();
    aggregator.accept({
      order: 0, text: "是的，我们继续", final: true,
      words: [{ text: "是的，我们继续", start: 0, end: 160, confidence: 0.2 }],
    });
    aggregator.accept({
      order: 1, text: "是", final: true, words: [],
    });
    aggregator.accept({
      order: 2, text: "ok", final: true,
      words: [{ text: "ok", start: 0, end: 700, confidence: 0.2 }],
    });
    vi.runAllTimers();
    // Adjacent final chunks are deliberately merged into a single thought;
    // the important property is that every substantive input remains present.
    expect(sent).toEqual(["是的，我们继续 是 ok"]);
  });

  it("never sends a lone filler or a recognized echo", () => {
    const { aggregator, sent, ignored } = create({
      isEcho: (text) => text.includes("我上次说过"),
    });
    expect(aggregator.accept({ order: 0, text: "嗯。", final: true })).toBe("filler");
    aggregator.accept({ order: 1, text: "我上次说过那样做", final: true });
    vi.advanceTimersByTime(10000);
    expect(sent).toEqual([]);
    expect(ignored.map((item) => item.kind)).toEqual(["filler", "echo"]);
  });

  it("does not send an unrelated filler twice or interrupt a pending thought", () => {
    const { aggregator, sent, ignored } = create();
    aggregator.accept({ order: 0, text: "我想问明天的天气", final: true });
    vi.advanceTimersByTime(500);
    aggregator.accept({ order: 1, text: "嗯", final: true });
    vi.advanceTimersByTime(1300);
    expect(sent).toEqual(["我想问明天的天气"]);
    vi.advanceTimersByTime(3000);
    expect(sent).toHaveLength(1);
    expect(ignored[ignored.length - 1]?.pending).toBe("我想问明天的天气");
  });

  it("deduplicates final WebSocket messages by turn order", () => {
    const { aggregator, sent } = create();
    aggregator.accept({ order: 4, text: "说完了", final: true });
    aggregator.accept({ order: 4, text: "说完了", final: true });
    vi.runAllTimers();
    expect(sent).toEqual(["说完了"]);
  });

  it("cancels an unsent transcript when listening is stopped", () => {
    const { aggregator, sent, changes } = create();
    aggregator.accept({ order: 0, text: "还没发出去", final: true });
    aggregator.clear();
    vi.runAllTimers();
    expect(sent).toEqual([]);
    expect(changes[changes.length - 1]).toEqual({ text: "", waiting: false });
  });

  it("reports the settling state so the UI can tell listening from waiting", () => {
    const { aggregator, changes } = create();
    aggregator.accept({ order: 0, text: "第一句", final: true });
    expect(changes[changes.length - 1]).toEqual({ text: "第一句", waiting: true });
    aggregator.accept({ order: 1, text: "后面还在继续", final: false });
    expect(changes[changes.length - 1]).toEqual({
      text: "第一句 后面还在继续",
      waiting: false,
    });
  });
});
