import { describe, expect, it } from "vitest";
import { audioPath, demoText, demoTime } from "./demoModel";
import scenarios from "./demoScenarios.json";

const languages = ["zh", "en"] as const;

describe("prerecorded demo scripts", () => {
  it("has distinct, nonempty bilingual dialogue for every role", () => {
    expect(scenarios).toHaveLength(3);
    const ids = new Set();
    const clips = new Set();
    for (const scene of scenarios) {
      expect(ids.has(scene.id)).toBe(false);
      ids.add(scene.id);
      expect(scene.steps.length).toBeGreaterThan(0);
      expect(scene.steps[0].who).toBe("agent");
      scene.steps.forEach((step, index) => {
        expect(["agent", "user"]).toContain(step.who);
        for (const lang of languages) {
          expect(step.text[lang].trim().length).toBeGreaterThan(0);
          clips.add(audioPath(scene.id, index, lang));
        }
        if (step.source) expect(step.source.url.startsWith("https://")).toBe(true);
      });
    }
    expect(clips.size).toBe(scenarios.reduce((sum, scene) => sum + scene.steps.length, 0) * languages.length);
  });

  it("maps stable locale-specific audio files without accepting traversal", () => {
    expect(audioPath("trip", 2, "en")).toBe("/demo/trip-03-en.wav");
    expect(audioPath("quiet", 0, "zh")).toBe("/demo/quiet-01-zh.wav");
    expect(() => audioPath("../other-story", 0, "zh")).toThrow();
    expect(() => audioPath("exam", -1, "zh")).toThrow();
  });

  it("displays the real local clock without putting it in the stored script", () => {
    const date = new Date("2026-12-27T10:00:00Z");
    expect(demoTime("en", date)).toBe(new Intl.DateTimeFormat("en", {
      weekday: "short", hour: "2-digit", minute: "2-digit",
    }).format(date));
    expect(demoText("At {now}", "en")).not.toContain("{now}");
    expect(demoText("At {now}", "en").startsWith("At ")).toBe(true);
  });
});
