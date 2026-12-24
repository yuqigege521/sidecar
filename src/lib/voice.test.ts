import { afterEach, describe, expect, it } from "vitest";
import {
  AAI_VOICES,
  DEFAULT_AAI_VOICE,
  DEFAULT_PREFS,
  ENGLISH_TTS_LANGUAGE,
  VOICE_STORAGE_KEY,
  VOICE_STYLES,
  getVoicePrefs,
  loadVoicePrefs,
  saveVoicePrefs,
  ttsVoiceFor,
  voicesForLang,
  type VoicePrefs,
} from "./voice";

function fakeStorage(raw: string | null) {
  const written: Record<string, string> = {};
  return {
    written,
    storage: {
      getItem: (key: string) => (key === VOICE_STORAGE_KEY ? raw : null),
      setItem: (key: string, value: string) => {
        written[key] = value;
      },
    },
  };
}

afterEach(() => {
  localStorage.removeItem(VOICE_STORAGE_KEY);
});

describe("loadVoicePrefs", () => {
  it("returns the defaults with no saved value", () => {
    expect(loadVoicePrefs(fakeStorage(null).storage)).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS.engine).toBe("assemblyai");
    expect(DEFAULT_PREFS.aaiVoice).toBe("aai-hongbin");
    expect(DEFAULT_PREFS.style).toBe("natural");
  });

  it("survives invalid JSON and storage errors", () => {
    expect(loadVoicePrefs(fakeStorage("{not json").storage)).toEqual(DEFAULT_PREFS);
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadVoicePrefs(throwing)).toEqual(DEFAULT_PREFS);
  });

  it("migrates an old browser-only save to the browser engine", () => {
    const saved = JSON.stringify({ voiceURI: "Microsoft Huihui", style: "low" });
    expect(loadVoicePrefs(fakeStorage(saved).storage)).toEqual({
      engine: "browser",
      voiceURI: "Microsoft Huihui",
      aaiVoice: DEFAULT_PREFS.aaiVoice,
      style: "low",
    });
  });

  it("keeps explicit engine / voice / style choices", () => {
    const saved: VoicePrefs = {
      engine: "assemblyai",
      voiceURI: "x",
      aaiVoice: "aai-heitung",
      style: "fast",
    };
    expect(loadVoicePrefs(fakeStorage(JSON.stringify(saved)).storage)).toEqual(saved);
  });

  it("falls back on unknown style, voice or engine values", () => {
    const saved = JSON.stringify({
      engine: "weird",
      voiceURI: "",
      aaiVoice: "aai-nope",
      style: "turbo",
    });
    expect(loadVoicePrefs(fakeStorage(saved).storage)).toEqual({
      engine: DEFAULT_PREFS.engine,
      voiceURI: "",
      aaiVoice: DEFAULT_PREFS.aaiVoice,
      style: "natural",
    });
  });
});

describe("saveVoicePrefs / getVoicePrefs", () => {
  it("writes to localStorage and updates the live prefs", () => {
    const next: VoicePrefs = {
      engine: "browser",
      voiceURI: "voice-1",
      aaiVoice: "aai-selena",
      style: "bright",
    };
    saveVoicePrefs(next);
    expect(getVoicePrefs()).toEqual(next);
    expect(JSON.parse(localStorage.getItem(VOICE_STORAGE_KEY) ?? "null")).toEqual(next);
    // round-trip through load
    expect(loadVoicePrefs()).toEqual(next);
  });

  it("ignores storage write failures but still updates in-memory prefs", () => {
    const next: VoicePrefs = { ...DEFAULT_PREFS, style: "low" };
    saveVoicePrefs(next, {
      setItem: () => {
        throw new Error("quota");
      },
    });
    expect(getVoicePrefs()).toEqual(next);
  });
});

describe("voice catalogs", () => {
  it("every style has a rate and pitch offset and unique ids", () => {
    const ids = VOICE_STYLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const style of VOICE_STYLES) {
      expect(style.rate).toBeGreaterThan(0.5);
      expect(Math.abs(style.pitchOffset)).toBeLessThanOrEqual(0.3);
    }
  });

  it("every AssemblyAI voice has a slug, label and supported language", () => {
    const ids = AAI_VOICES.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const voice of AAI_VOICES) {
      expect(voice.id).toMatch(/^aai-[a-z]+$/);
      expect(["chinese", "cantonese"]).toContain(voice.lang);
      expect(["zh", "en"]).toContain(voice.native);
    }
  });
});

describe("ttsVoiceFor (voice follows the interface language)", () => {
  const prefs = (aaiVoice: string): VoicePrefs => ({ ...DEFAULT_PREFS, aaiVoice });

  it("Chinese mode keeps the saved voice and its own text language", () => {
    expect(ttsVoiceFor("zh", prefs("aai-hongbin"))).toEqual({
      voiceId: "aai-hongbin",
      language: "chinese",
    });
    expect(ttsVoiceFor("zh", prefs("aai-heitung"))).toEqual({
      voiceId: "aai-heitung",
      language: "cantonese",
    });
    expect(ttsVoiceFor("zh", prefs("aai-selena"))).toEqual({
      voiceId: "aai-selena",
      language: "chinese",
    });
    expect(ttsVoiceFor("zh", prefs("aai-nope"))).toEqual({
      voiceId: "aai-hongbin",
      language: "chinese",
    });
  });

  it("English mode asks for English text and swaps a Chinese-only voice", () => {
    // Default voice is Hongbin (Mandarin) → English default instead.
    expect(ttsVoiceFor("en", prefs("aai-hongbin"))).toEqual({
      voiceId: DEFAULT_AAI_VOICE.en,
      language: ENGLISH_TTS_LANGUAGE,
    });
    expect(ttsVoiceFor("en", prefs("aai-heitung"))).toEqual({
      voiceId: DEFAULT_AAI_VOICE.en,
      language: "english",
    });
    // An English-native voice the user picked is kept.
    expect(ttsVoiceFor("en", prefs("aai-charlotte"))).toEqual({
      voiceId: "aai-charlotte",
      language: "english",
    });
    expect(ttsVoiceFor("en", prefs("aai-montgomery"))).toEqual({
      voiceId: "aai-montgomery",
      language: "english",
    });
    // Unknown saved voice in English mode → the English default.
    expect(ttsVoiceFor("en", prefs("aai-nope"))).toEqual({
      voiceId: DEFAULT_AAI_VOICE.en,
      language: "english",
    });
  });

  it("the English default is an English-native voice", () => {
    const def = AAI_VOICES.find((v) => v.id === DEFAULT_AAI_VOICE.en);
    expect(def?.native).toBe("en");
    const zhDef = AAI_VOICES.find((v) => v.id === DEFAULT_AAI_VOICE.zh);
    expect(zhDef?.native).toBe("zh");
  });
});

describe("voicesForLang", () => {
  it("lists the interface language's native voices first, keeping all of them", () => {
    const en = voicesForLang("en");
    const zh = voicesForLang("zh");
    expect(en).toHaveLength(AAI_VOICES.length);
    expect(zh).toHaveLength(AAI_VOICES.length);
    expect(en[0].native).toBe("en");
    expect(zh[0].native).toBe("zh");
    // The boundary: all English-native ones first for en.
    const enCount = AAI_VOICES.filter((v) => v.native === "en").length;
    expect(en.slice(0, enCount).every((v) => v.native === "en")).toBe(true);
    expect(en.slice(enCount).every((v) => v.native === "zh")).toBe(true);
  });
});
