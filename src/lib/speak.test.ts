import { describe, expect, it } from "vitest";
import { sentencePrefix, splitSentences } from "./speak";

describe("splitSentences", () => {
  it("splits Chinese sentences on end punctuation", () => {
    expect(
      splitSentences("紧张正常。我刚帮你查了，周三上午考场人不算多。要不要我把要点念给你听？"),
    ).toEqual([
      "紧张正常。",
      "我刚帮你查了，周三上午考场人不算多。",
      "要不要我把要点念给你听？",
    ]);
  });

  it("returns a single sentence when there is no end punctuation", () => {
    expect(splitSentences("先别浪，稳一点")).toEqual(["先别浪，稳一点"]);
  });

  it("keeps closing quotes with the sentence they end", () => {
    expect(splitSentences("他说“先别浪。”然后沉默了。")).toEqual([
      "他说“先别浪。”",
      "然后沉默了。",
    ]);
  });

  it("splits English sentences and doesn't split decimals", () => {
    expect(splitSentences("Nice work. Keep it at 3.5 stars!")).toEqual([
      "Nice work.",
      "Keep it at 3.5 stars!",
    ]);
  });

  it("treats newlines as breaks and drops blanks", () => {
    expect(splitSentences("第一行\n\n第二行")).toEqual(["第一行", "第二行"]);
    expect(splitSentences("   ")).toEqual([]);
    expect(splitSentences("")).toEqual([]);
  });

  it("keeps ellipsis and semicolons as break points", () => {
    expect(splitSentences("嗯……我想想；好像是这样。")).toEqual([
      "嗯……",
      "我想想；",
      "好像是这样。",
    ]);
  });
});

describe("sentencePrefix", () => {
  it("keeps only complete sentences while text is still streaming", () => {
    expect(sentencePrefix("紧张正常。我刚帮你查了，周三上午")).toBe("紧张正常。");
    expect(sentencePrefix("紧张正常。周三上午人不多。要不要")).toBe(
      "紧张正常。周三上午人不多。",
    );
  });

  it("is empty until the first boundary, and whole at the end", () => {
    expect(sentencePrefix("还在生成没有标点")).toBe("");
    expect(sentencePrefix("好了。")).toBe("好了。");
    expect(sentencePrefix("")).toBe("");
  });

  it("handles quotes, ellipsis and decimals like splitSentences", () => {
    expect(sentencePrefix("他说“先别浪。”然后")).toBe("他说“先别浪。”");
    expect(sentencePrefix("嗯……我想想")).toBe("嗯……");
    expect(sentencePrefix("Wait. Keep it at 3.5")).toBe("Wait. ");
  });
});
