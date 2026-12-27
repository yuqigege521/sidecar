import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const nodeRequire = createRequire(import.meta.url);
const locale = nodeRequire("../../electron/locale.cjs") as {
  preferredSystemLanguages: (app?: {
    getPreferredSystemLanguages?: (() => unknown) | null;
    getLocale?: (() => unknown) | null;
  } | null) => string[];
};

describe("desktop language preferences", () => {
  it("reads the supported Electron preferred-language list", () => {
    expect(locale.preferredSystemLanguages({
      getPreferredSystemLanguages: () => ["en-GB", "zh-CN"],
    })).toEqual(["en-GB", "zh-CN"]);
  });

  it("uses app locale when no preferred language is available", () => {
    expect(locale.preferredSystemLanguages({
      getPreferredSystemLanguages: () => [],
      getLocale: () => "en-US",
    })).toEqual(["en-US"]);
    expect(locale.preferredSystemLanguages({
      getPreferredSystemLanguages: () => { throw new Error("not ready"); },
      getLocale: () => "zh-CN",
    })).toEqual(["zh-CN"]);
  });

  it("returns no preferences when a desktop API is unavailable", () => {
    expect(locale.preferredSystemLanguages(null)).toEqual([]);
    expect(locale.preferredSystemLanguages({ getPreferredSystemLanguages: null })).toEqual([]);
  });
});
