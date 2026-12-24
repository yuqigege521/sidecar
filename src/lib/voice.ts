/* Spoken-voice preferences: AssemblyAI TTS voices + browser speech synthesis. */

import { t } from "./i18n";

export const VOICE_STYLES = [
  { id: "natural", label: t("自然"), rate: 1.02, pitchOffset: 0 },
  { id: "low", label: t("低沉"), rate: 0.94, pitchOffset: -0.22 },
  { id: "bright", label: t("清亮"), rate: 1.08, pitchOffset: 0.22 },
  { id: "fast", label: t("连珠炮"), rate: 1.2, pitchOffset: 0.05 },
] as const;

export type VoiceStyleId = (typeof VOICE_STYLES)[number]["id"];

export type VoiceEngine = "assemblyai" | "browser";

/** AssemblyAI Text-to-Speech voices (slugs from assemblyai.com/docs/tts/voices). */
export const AAI_VOICES = [
  { id: "aai-hongbin", label: t("Hongbin · 普通话男声"), lang: "chinese" },
  { id: "aai-heitung", label: t("Hei-tung · 粤语女声"), lang: "cantonese" },
  { id: "aai-selena", label: t("Selena · 英语女声（清亮）"), lang: "chinese" },
  { id: "aai-charlotte", label: t("Charlotte · 英语女声（成熟）"), lang: "chinese" },
  { id: "aai-montgomery", label: t("Montgomery · 英语男声（低沉）"), lang: "chinese" },
  { id: "aai-wallace", label: t("Wallace · 英语男声（高音）"), lang: "chinese" },
  { id: "aai-arno", label: t("Arno · 英语男声（沙哑）"), lang: "chinese" },
  { id: "aai-darla", label: t("Darla · 英语女声（温暖）"), lang: "chinese" },
] as const;

export type VoicePrefs = {
  engine: VoiceEngine;
  voiceURI: string;
  aaiVoice: string;
  style: VoiceStyleId;
};

export const DEFAULT_PREFS: VoicePrefs = {
  engine: "assemblyai",
  voiceURI: "",
  aaiVoice: "aai-hongbin",
  style: "natural",
};

export const VOICE_STORAGE_KEY = "sidecar_voice";

/** Read saved prefs, migrating the older browser-only shape. */
export function loadVoicePrefs(
  storage?: Pick<Storage, "getItem"> | null,
): VoicePrefs {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = store?.getItem(VOICE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VoicePrefs>;
      const style = VOICE_STYLES.some((s) => s.id === parsed.style)
        ? (parsed.style as VoiceStyleId)
        : "natural";
      // Older saves were browser-only ({voiceURI, style}): keep that choice.
      const engine: VoiceEngine =
        parsed.engine === "browser" || parsed.engine === "assemblyai"
          ? parsed.engine
          : parsed.voiceURI
            ? "browser"
            : DEFAULT_PREFS.engine;
      const aaiVoice = AAI_VOICES.some((v) => v.id === parsed.aaiVoice)
        ? (parsed.aaiVoice as string)
        : DEFAULT_PREFS.aaiVoice;
      return {
        engine,
        voiceURI: typeof parsed.voiceURI === "string" ? parsed.voiceURI : "",
        aaiVoice,
        style,
      };
    }
  } catch {
    // ignore storage failures
  }
  return { ...DEFAULT_PREFS };
}

let prefs: VoicePrefs = loadVoicePrefs();

/** Current prefs (live binding: updated by saveVoicePrefs). */
export function getVoicePrefs(): VoicePrefs {
  return prefs;
}

export function saveVoicePrefs(
  next: VoicePrefs,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  prefs = next;
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    store?.setItem(VOICE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

/** Voices the browser can speak in; Chinese first, then English/default. */
export function availableVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return [];
  }
  const voices = window.speechSynthesis.getVoices();
  const zh = voices.filter((v) => v.lang.toLowerCase().startsWith("zh"));
  const rest = voices.filter(
    (v) =>
      !v.lang.toLowerCase().startsWith("zh") &&
      (v.lang.toLowerCase().startsWith("en") || v.default),
  );
  return [...zh, ...rest];
}
