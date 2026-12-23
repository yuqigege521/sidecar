import { describe, expect, it } from "vitest";
import { mergeMemoryLines, relatedMemoryLines } from "./memoryText";

describe("mergeMemoryLines", () => {
  it("trims, drops blanks and duplicates, and keeps the first order", () => {
    expect(
      mergeMemoryLines([
        [" 用户喜欢 AI ", "", "   "],
        ["用户喜欢 AI", "在考驾照"],
        ["AI", "在考驾照"],
      ]),
    ).toEqual(["用户喜欢 AI", "在考驾照", "AI"]);
  });

  it("dedupes case-insensitively", () => {
    expect(mergeMemoryLines([["Likes coffee"], ["likes coffee"]])).toEqual([
      "Likes coffee",
    ]);
  });

  it("caps the result at the limit", () => {
    const lines = Array.from({ length: 10 }, (_, i) => `事实 ${i}`);
    expect(mergeMemoryLines([lines], 4)).toEqual([
      "事实 0",
      "事实 1",
      "事实 2",
      "事实 3",
    ]);
  });

  it("tolerates empty groups and non-string junk", () => {
    expect(mergeMemoryLines([[], [undefined as unknown as string, "ok"]])).toEqual([
      "ok",
    ]);
  });
});

describe("relatedMemoryLines", () => {
  it("drops hits already present in the memory block or repeated", () => {
    expect(
      relatedMemoryLines(
        ["用户喜欢玩英雄联盟", "用户喜欢手冲咖啡", "用户喜欢手冲咖啡", " "],
        "- 用户喜欢 AI\n- 用户喜欢玩英雄联盟",
      ),
    ).toEqual(["用户喜欢手冲咖啡"]);
  });

  it("matches the existing block case-insensitively", () => {
    expect(
      relatedMemoryLines(["Likes Coffee"], "- likes coffee every morning"),
    ).toEqual([]);
  });

  it("caps how many related lines are added", () => {
    const hits = Array.from({ length: 12 }, (_, i) => `旧记忆 ${i}`);
    expect(relatedMemoryLines(hits, "", 3)).toEqual([
      "旧记忆 0",
      "旧记忆 1",
      "旧记忆 2",
    ]);
  });

  it("returns nothing when there is no existing text and no hits", () => {
    expect(relatedMemoryLines([], "anything")).toEqual([]);
  });
});
