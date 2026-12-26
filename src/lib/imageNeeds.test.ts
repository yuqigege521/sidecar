import { expect, it } from "vitest";
import { wantsVisualContext } from "./imageNeeds";

it("detects explicit screen questions and referents", () => {
  expect(wantsVisualContext("这个按钮怎么点？")).toBe(true);
  expect(wantsVisualContext("这一层怎么打")).toBe(true);
  expect(wantsVisualContext("what does this icon mean?")).toBe(true);
});

it("does not attach pictures to ordinary messages or silence commands", () => {
  for (const text of ["今天过得怎么样", "安静点", "继续陪我", "stop talking", "tell me a joke"]) {
    expect(wantsVisualContext(text), text).toBe(false);
  }
});
