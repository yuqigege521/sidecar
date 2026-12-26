import { describe, expect, it } from "vitest";
import {
  conversationMode,
  replyPacingGuidance,
  selectRelevantMemories,
  shouldLookUpProfile,
} from "./conversationGuidance";

describe("ordinary conversation and visual requests", () => {
  it("separates casual companionship from visual requests", () => {
    expect(conversationMode("唉，好无聊啊！", false)).toBe("companionship");
    expect(conversationMode("哼。", false)).toBe("companionship");
    expect(conversationMode("I'm bored", false)).toBe("companionship");
    expect(conversationMode("屏幕上的这个按钮怎么点？", true)).toBe("visual");
    expect(conversationMode("你还记得我这么喜欢这个游戏吗？", false)).toBe("general");
  });

  it("does not fetch a whole profile for a casual short turn", () => {
    expect(shouldLookUpProfile("哼", "companionship")).toBe(false);
    expect(shouldLookUpProfile("我好无聊", "companionship")).toBe(false);
    expect(shouldLookUpProfile("你还记得我的名字吗", "general")).toBe(true);
    expect(shouldLookUpProfile("屏幕这个字是什么", "visual")).toBe(true);
  });

  it("only gives relevant old memories to a topical turn", () => {
    const lines = ["用户正在 Dusk Hero 的 3-10 关挑战", "用户喜欢周杰伦的音乐"];
    expect(selectRelevantMemories(lines, "我好无聊")).toEqual([]);
    expect(selectRelevantMemories(lines, "Dusk Hero 又换版本了"))
      .toEqual(["用户正在 Dusk Hero 的 3-10 关挑战"]);
    expect(selectRelevantMemories(lines, "你喜欢周杰伦吗"))
      .toEqual(["用户喜欢周杰伦的音乐"]);
    // Explicit recall still exposes known facts; no rows are deleted.
    expect(selectRelevantMemories(lines, "你还记得关于我的事吗")).toEqual(lines);
  });

  it("paces follow-ups rather than repeating old questions", () => {
    expect(replyPacingGuidance("companionship", 2)).toContain("本次不要再发问");
    expect(replyPacingGuidance("general", 1)).toContain("不要重复相同的问题");
    expect(replyPacingGuidance("visual", 3)).toBe("");
  });
});
