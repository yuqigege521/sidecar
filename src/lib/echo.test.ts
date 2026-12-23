import { describe, expect, it } from "vitest";
import { looksLikeEcho, normalizeSpeech } from "./echo";

describe("normalizeSpeech", () => {
  it("strips punctuation, spaces and case", () => {
    expect(normalizeSpeech("你好，今天 天气 怎么样？")).toBe("你好今天天气怎么样");
    expect(normalizeSpeech("Hello, World!")).toBe("helloworld");
  });
});

describe("looksLikeEcho", () => {
  const spoken = "先别急，慢慢来，我在这儿陪你。";

  it("matches a transcript that is contained in what was spoken", () => {
    expect(looksLikeEcho("慢慢来，我在这儿陪你", spoken)).toBe(true);
  });

  it("matches with ASR noise when most characters overlap", () => {
    // "先别及，慢慢来，我在这儿陪你" — 急 misheard as 及, missing punctuation
    expect(looksLikeEcho("先别及，慢慢来，我在这儿陪你", spoken)).toBe(true);
  });

  it("does not match a genuinely different sentence", () => {
    expect(looksLikeEcho("今天天气怎么样", spoken)).toBe(false);
    expect(looksLikeEcho("我想吃火锅", spoken)).toBe(false);
  });

  it("empty inputs are not echoes", () => {
    expect(looksLikeEcho("", spoken)).toBe(false);
    expect(looksLikeEcho("你好", "")).toBe(false);
    expect(looksLikeEcho("   ", "  ")).toBe(false);
  });

  it("a single-character transcript never counts as an echo on its own", () => {
    expect(looksLikeEcho("好", spoken)).toBe(false);
  });
});
