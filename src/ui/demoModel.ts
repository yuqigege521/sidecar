import { getLang, langTag, type Lang } from "../lib/i18n";

export type LocalText = { zh: string; en: string };

export type DemoTag = {
  kind: "memory" | "search" | "time";
  text: LocalText;
};

export type DemoStep = {
  who: "agent" | "user";
  text: LocalText;
  tags?: DemoTag[];
  source?: {
    label: LocalText;
    note: LocalText;
    url: string;
  };
};

export type DemoScenario = {
  id: string;
  title: LocalText;
  summary: LocalText;
  steps: DemoStep[];
};

export function audioPath(sceneId: string, step: number, lang: Lang): string {
  if (!/^[a-z][a-z0-9-]*$/i.test(sceneId)) throw new Error("Invalid demo id");
  if (!Number.isInteger(step) || step < 0 || step > 99) throw new Error("Invalid demo step");
  if (lang !== "zh" && lang !== "en") throw new Error("Unsupported demo language");
  return `/demo/${sceneId}-${String(step + 1).padStart(2, "0")}-${lang}.wav`;
}

/** An actual browser-local clock, never a remembered user date or remote schedule. */
export function demoTime(lang: Lang, now = new Date()): string {
  return new Intl.DateTimeFormat(langTag(lang), {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
}

/** Raw copy stays out of HTML; text placeholders are replaced locally. */
export function demoGapMs(nextSpeaker: DemoStep["who"]): number {
  return nextSpeaker === "user" ? 1100 : 750;
}

export function demoText(text: string, lang: Lang, now?: Date): string {
  return text.replace(/\{now\}/g, demoTime(lang, now));
}

export function agentLabel(lang: Lang = getLang()): string {
  return lang === "en" ? "Companion" : "搭子";
}

export function demoUserLabel(lang: Lang = getLang()): string {
  return lang === "en" ? "Example user" : "示例用户";
}
