import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// electron/shell-i18n.cjs is plain CommonJS (no Electron imports).
const nodeRequire = createRequire(import.meta.url);
const shell = nodeRequire("../../electron/shell-i18n.cjs") as {
  SHELL_STRINGS: Record<"zh" | "en", Record<string, string>>;
  shellStrings: (lang: unknown) => Record<string, string>;
  format: (template: string, ...args: Array<string | number>) => string;
};

describe("electron shell strings", () => {
  it("has the same keys in zh and en, all non-empty", () => {
    const zh = Object.keys(shell.SHELL_STRINGS.zh).sort();
    const en = Object.keys(shell.SHELL_STRINGS.en).sort();
    expect(en).toEqual(zh);
    for (const key of zh) {
      expect(shell.SHELL_STRINGS.zh[key].length).toBeGreaterThan(0);
      expect(shell.SHELL_STRINGS.en[key].length).toBeGreaterThan(0);
    }
  });

  it("English strings carry no Chinese characters", () => {
    for (const value of Object.values(shell.SHELL_STRINGS.en)) {
      expect(/[\u4e00-\u9fff]/.test(value)).toBe(false);
    }
  });

  it("shellStrings falls back to Chinese for unknown languages", () => {
    expect(shell.shellStrings("en")).toBe(shell.SHELL_STRINGS.en);
    expect(shell.shellStrings("zh")).toBe(shell.SHELL_STRINGS.zh);
    expect(shell.shellStrings("fr")).toBe(shell.SHELL_STRINGS.zh);
    expect(shell.shellStrings(undefined)).toBe(shell.SHELL_STRINGS.zh);
  });

  it("format fills {0} placeholders", () => {
    expect(shell.format(shell.SHELL_STRINGS.en.unread, 3)).toBe("Sidecar — 3 unread");
    expect(shell.format(shell.SHELL_STRINGS.zh.unread, 2)).toBe("Sidecar 旁白 — 2 条未读");
    expect(shell.format(shell.SHELL_STRINGS.en.trayCapture, "Ctrl+Shift+Space")).toContain(
      "Ctrl+Shift+Space",
    );
    expect(shell.format("no slots", 1)).toBe("no slots");
    expect(shell.format("missing {1}", "a")).toBe("missing {1}");
  });
});
