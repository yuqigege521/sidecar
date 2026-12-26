import { describe, expect, it } from "vitest";
import { screenSpeech } from "./screenOutcome";

describe("visual silence", () => {
  it("never turns an automatic skip into another speaker prompt", () => {
    expect(screenSpeech({ skip: true }, false)).toBeNull();
    expect(screenSpeech({ skip: true, activity: "在打副本" }, false)).toBeNull();
  });

  it("still gives an explicit request direct, useful feedback", () => {
    expect(screenSpeech({ skip: true, activity: "在打副本" }, true)).toContain("打副本");
    expect(screenSpeech({ skip: true }, true)).toContain("看到这屏");
  });

  it("returns an ordinary remark when there is one", () => {
    expect(screenSpeech({ skip: false, remark: "左下角有个保存按钮。" }, false)).toContain("保存");
  });
});
