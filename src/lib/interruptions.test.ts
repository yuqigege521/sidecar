import { expect, it } from "vitest";
import { allowsAgentInterruption } from "./interruptions";

it("blocks background interruptions but not a direct response", () => {
  expect(allowsAgentInterruption("remark", false)).toBe(false);
  expect(allowsAgentInterruption("proactive", false)).toBe(false);
  expect(allowsAgentInterruption("control", false)).toBe(false);
  expect(allowsAgentInterruption("reply", false)).toBe(true);
  expect(allowsAgentInterruption("summary", false)).toBe(true);
});

it("allows all supported lines in normal mode, except a silent acknowledgement", () => {
  expect(allowsAgentInterruption("remark", true)).toBe(true);
  expect(allowsAgentInterruption("proactive", true)).toBe(true);
  expect(allowsAgentInterruption("control", true)).toBe(false);
});
