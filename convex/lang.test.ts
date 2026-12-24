import { describe, expect, it } from "vitest";
import { wantsEnglish, withLanguage } from "./lang";

const BASE = "你是用户的老朋友式 AI 搭子。";

describe("withLanguage", () => {
  it("leaves the prompt untouched for zh / missing / unknown languages", () => {
    expect(withLanguage(BASE, "zh")).toBe(BASE);
    expect(withLanguage(BASE, undefined)).toBe(BASE);
    expect(withLanguage(BASE, null)).toBe(BASE);
    expect(withLanguage(BASE, "fr")).toBe(BASE);
  });

  it("appends an English-reply directive for en", () => {
    const out = withLanguage(BASE, "en");
    expect(out.startsWith(BASE)).toBe(true);
    expect(out).toContain("IMPORTANT");
    expect(out).toContain("English");
    expect(out).toContain("JSON keys");
  });

  it("wantsEnglish is true only for en", () => {
    expect(wantsEnglish("en")).toBe(true);
    expect(wantsEnglish("zh")).toBe(false);
    expect(wantsEnglish(undefined)).toBe(false);
  });
});
