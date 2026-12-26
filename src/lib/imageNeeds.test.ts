import { expect, it } from "vitest";
import { wantsVisualContext } from "./imageNeeds";

it("detects explicit screen questions and referents", () => {
  expect(wantsVisualContext("这个按钮怎么点？")).toBe(true);
  expect(wantsVisualContext("这一层怎么打")).toBe(true);
  expect(wantsVisualContext("what does this icon mean?")).toBe(true);
});

it("does not attach pictures to ordinary messages or silence commands", () => {
  for (const text of ["今天过得怎么样", "安静点", "继续陪我", "stop talking", "tell me a joke", "我好无聊啊", "哼"]) {
    expect(wantsVisualContext(text), text).toBe(false);
  }
});

it("does not treat a generic phrase as a visual request", () => {
  for (const text of ["这个", "怎么办"]) {
    expect(wantsVisualContext(text), text).toBe(false);
  }
});
