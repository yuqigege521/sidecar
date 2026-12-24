// Speech output: the module-level playback queue (AssemblyAI TTS clips and the
// browser speech synthesis fallback), barge-in/cancel sequencing and the
// self-echo check.

import { getLang } from "./i18n";
import { splitSentences } from "./speak";
import { looksLikeEcho } from "./echo";
import { VOICE_STYLES, getVoicePrefs, ttsVoiceFor } from "./voice";
import { PERSONA_PITCH, type PersonaId } from "../ui/personas";

export type TtsSpeak = (args: {
  text: string;
  voiceId?: string;
  language?: string;
}) => Promise<{ url: string | null }>;

let currentAudio: HTMLAudioElement | null = null;

let speakSeq = 0;

// Keep several recent sentences: playback can take much longer than a simple
// four-second window, and each sentence overwrites the previous one.
let recentSpoken: { text: string; at: number }[] = [];

let lastSpokenAt = 0;

const QUIET_ECHO_WINDOW_MS = 4000;
const ACTIVE_ECHO_WINDOW_MS = 30000;

/** True when a fresh transcript is probably the agent's own voice. */
export function isSelfEcho(transcript: string): boolean {
  const now = Date.now();
  recentSpoken = recentSpoken.filter((item) => now - item.at < 60000);
  const playing =
    currentAudio !== null ||
    speechDraining ||
    (typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      window.speechSynthesis.speaking);
  const windowMs = playing ? ACTIVE_ECHO_WINDOW_MS : QUIET_ECHO_WINDOW_MS;
  return (
    now - lastSpokenAt < windowMs &&
    recentSpoken.some((item) => looksLikeEcho(transcript, item.text))
  );
}

// Streaming replies are spoken sentence by sentence: each new sentence waits
// in this queue behind the one still playing instead of cutting it off.
let speechQueue: string[] = [];

let speechDraining = false;

/** Stop whatever is being spoken (browser voice or an AssemblyAI clip). */
export function stopSpeaking() {
  speakSeq++;
  speechQueue = [];
  lastSpokenAt = Date.now();
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (currentAudio) {
    try {
      currentAudio.pause();
    } catch {
      // already stopped
    }
    currentAudio = null;
  }
}

/**
 * Resolve when an audio clip finishes, errors, or the speech was superseded
 * (a newer line or a stop bumped `speakSeq`).
 */
export function waitForAudio(
  audio: HTMLAudioElement,
  seq: number,
): Promise<"ended" | "error" | "stopped"> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setInterval(() => {
      if (seq !== speakSeq) {
        try {
          audio.pause();
        } catch {
          // already stopped
        }
        finish("stopped");
      }
    }, 150);
    const finish = (result: "ended" | "error" | "stopped") => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearInterval(timer);
      resolve(result);
    };
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      lastSpokenAt = Date.now();
      finish("ended");
    };
    audio.onerror = () => {
      if (currentAudio === audio) currentAudio = null;
      finish("error");
    };
    void audio.play().catch(() => finish("error"));
  });
}

/**
 * Speak a line with the selected engine: AssemblyAI Text-to-Speech when an
 * action is available (falls back to the browser voice if it fails). Longer
 * replies are split into sentences, all requested up front so the first
 * sentence plays while the rest are still synthesizing.
 */
export async function speakNow(text: string, persona: PersonaId, tts?: TtsSpeak) {
  recentSpoken.push({ text, at: Date.now() });
  recentSpoken = recentSpoken.slice(-8);
  lastSpokenAt = Date.now();
  const seq = speakSeq;
  const style =
    VOICE_STYLES.find((s) => s.id === getVoicePrefs().style) ?? VOICE_STYLES[0];

  if (getVoicePrefs().engine === "assemblyai" && tts) {
    // The voice + text language follow the interface language: English UI asks
    // AssemblyAI for English text with an English-native voice.
    const voice = ttsVoiceFor(getLang(), getVoicePrefs());
    const sentences = splitSentences(text);
    if (sentences.length === 0) return;
    try {
      const requests = sentences.map((sentence) =>
        tts({ text: sentence, voiceId: voice.voiceId, language: voice.language }),
      );
      // If we bail out on one failed sentence, the other requests may still
      // reject later; swallow those so they don't surface as unhandled.
      requests.forEach((request) => {
        void request.catch(() => undefined);
      });
      for (let index = 0; index < sentences.length; index++) {
        let result: { url: string | null };
        try {
          result = await requests[index];
        } catch (error) {
          // A failed first sentence means TTS is down: use the browser voice.
          if (index === 0) throw error;
          continue;
        }
        if (seq !== speakSeq) return; // superseded by a newer line or a stop
        if (!result.url) continue;
        const audio = new Audio(result.url);
        audio.playbackRate = style.rate;
        currentAudio = audio;
        const outcome = await waitForAudio(audio, seq);
        if (outcome === "stopped") return;
      }
      return;
    } catch (error) {
      console.warn(
        "AssemblyAI TTS failed, falling back to browser voice:",
        error,
      );
      if (seq !== speakSeq) return;
    }
  }
  if (seq !== speakSeq) return;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = synth.getVoices();
  const chosen = getVoicePrefs().voiceURI
    ? voices.find((voice) => voice.voiceURI === getVoicePrefs().voiceURI)
    : undefined;
  const wantEn = getLang() === "en";
  const langVoice =
    chosen ??
    voices.find((voice) =>
      voice.lang.toLowerCase().startsWith(wantEn ? "en" : "zh"),
    );
  utterance.lang = langVoice?.lang ?? (wantEn ? "en-US" : "zh-CN");
  if (langVoice) utterance.voice = langVoice;
  utterance.rate = style.rate;
  utterance.pitch = Math.max(
    0.4,
    Math.min(2, PERSONA_PITCH[persona] + style.pitchOffset),
  );
  synth.speak(utterance);
}

/** Speak now, interrupting whatever was being said. */
export async function speakText(text: string, persona: PersonaId, tts?: TtsSpeak) {
  stopSpeaking();
  await speakNow(text, persona, tts);
}

/** Queue a line behind whatever is currently being spoken (streamed replies). */
export async function enqueueSpeech(text: string, persona: PersonaId, tts?: TtsSpeak) {
  speechQueue.push(text);
  if (speechDraining) return;
  speechDraining = true;
  try {
    while (speechQueue.length > 0) {
      const next = speechQueue.shift();
      if (!next) continue;
      await speakNow(next, persona, tts);
    }
  } finally {
    speechDraining = false;
  }
}
