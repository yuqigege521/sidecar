import { useEffect, useRef, useState } from "react";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { downsampleToInt16 } from "./lib/audio";
import {
  getLang,
  langTag,
  localizeServerError,
  setLang,
  t,
  type Lang,
} from "./lib/i18n";
import { sentencePrefix, splitSentences } from "./lib/speak";
import { looksLikeEcho } from "./lib/echo";
import {
  changeTriggered,
  frameSignature,
  isNearDuplicate,
  peekVideoSignature,
  stuckRecheckDue,
} from "./lib/frames";
import {
  dataUrlToBlob,
  getDesktopBridge,
  type DesktopBridge,
  type FocusBox,
} from "./lib/desktop";
import {
  AAI_VOICES,
  VOICE_STYLES,
  availableVoices,
  getVoicePrefs,
  saveVoicePrefs,
  ttsVoiceFor,
  voicesForLang,
  type VoicePrefs,
} from "./lib/voice";

const PERSONAS = [
  { id: "friend", label: t("老友"), desc: t("陪你玩、什么都聊，好奇你在干嘛") },
  { id: "roast", label: t("损友"), desc: t("嘴替吐槽，损但不恶毒") },
  { id: "commentator", label: t("解说员"), desc: t("实时解说你的操作") },
  { id: "coach", label: t("教练"), desc: t("先损一句，再给建议") },
] as const;

type PersonaId = (typeof PERSONAS)[number]["id"];

const PERSONA_BY_ID: Record<PersonaId, (typeof PERSONAS)[number]> = {
  friend: PERSONAS[0],
  roast: PERSONAS[1],
  commentator: PERSONAS[2],
  coach: PERSONAS[3],
};

const PERSONA_PAL: Record<PersonaId, string> = {
  friend: "pal-friend",
  roast: "pal-roast",
  commentator: "pal-commentator",
  coach: "pal-coach",
};

// Ring colour for the desktop pointer overlay, one per persona.
const PERSONA_RING: Record<PersonaId, string> = {
  friend: "#8b5cf6",
  roast: "#f43f5e",
  commentator: "#0ea5e9",
  coach: "#22c55e",
};

const PERSONA_PITCH: Record<PersonaId, number> = {
  friend: 1.0,
  roast: 1.0,
  commentator: 1.18,
  coach: 0.94,
};

const CADENCES = [
  { label: t("静默"), seconds: 0 },
  { label: t("很少"), seconds: 45 },
  { label: t("偶尔"), seconds: 15 },
  { label: t("话痨"), seconds: 5 },
] as const;

const FEATURES = [t("语音实时对话"), t("屏幕感知"), t("长期记忆"), t("主动找话题"), t("联网搜索")];

function errorMessage(error: unknown): string {
  return localizeServerError(
    error instanceof Error ? error.message : String(error),
  );
}

/** True on narrow (phone) viewports: orb rows shrink so nothing overflows. */
function useIsNarrow(breakpoint = 640): boolean {
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window === "undefined" ? false : window.innerWidth < breakpoint,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpoint]);
  return narrow;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function Elapsed({ since, until }: { since: number; until?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until !== undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const end = until ?? now;
  return (
    <span className="mono rounded-full border border-[#e3ddd2] bg-white/70 px-2.5 py-1 text-[13px] text-[#4b4f57]">
      {formatClock((end - since) / 1000)}
    </span>
  );
}

type TtsSpeak = (args: {
  text: string;
  voiceId?: string;
  language?: string;
}) => Promise<{ url: string | null }>;

let currentAudio: HTMLAudioElement | null = null;
let speakSeq = 0;
// What the agent last said out loud + when it last spoke, so the open mic's
// transcriptions can be checked against it (self-echo filter).
let lastSpokenText = "";
let lastSpokenAt = 0;
const ECHO_WINDOW_MS = 4000;

/** True when a fresh transcript is probably the agent's own voice. */
function isSelfEcho(transcript: string): boolean {
  return (
    Date.now() - lastSpokenAt < ECHO_WINDOW_MS &&
    looksLikeEcho(transcript, lastSpokenText)
  );
}

// Streaming replies are spoken sentence by sentence: each new sentence waits
// in this queue behind the one still playing instead of cutting it off.
let speechQueue: string[] = [];
let speechDraining = false;

/** Stop whatever is being spoken (browser voice or an AssemblyAI clip). */
function stopSpeaking() {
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

const BASE_TITLE = t("Sidecar 旁白 — 看得见你屏幕的语音搭子");
// index.html carries the Chinese title; in English mode replace it right away.
if (typeof document !== "undefined") document.title = BASE_TITLE;
let unreadCount = 0;

/** Background tab: bump the tab title and (if allowed) show a system notification. */
function notifyBackground(text: string) {
  if (typeof document === "undefined" || !document.hidden) return;
  unreadCount += 1;
  document.title = t("（{0}）Sidecar 旁白", unreadCount);
  getDesktopBridge()?.setUnread?.(unreadCount);
  try {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      new Notification(t("Sidecar 旁白"), {
        body: text.slice(0, 120),
        tag: "sidecar",
      });
    }
  } catch {
    // notifications unavailable
  }
}

/** Ask the browser for notification permission (needs a user gesture). */
function ensureNotifyPermission() {
  try {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission();
    }
  } catch {
    // notifications unavailable
  }
}

/** Coming back to the tab clears the unread marker in the title. */
function clearUnread() {
  unreadCount = 0;
  if (typeof document !== "undefined") document.title = BASE_TITLE;
  getDesktopBridge()?.setUnread?.(0);
}

/**
 * Resolve when an audio clip finishes, errors, or the speech was superseded
 * (a newer line or a stop bumped `speakSeq`).
 */
function waitForAudio(
  audio: HTMLAudioElement,
  seq: number,
): Promise<"ended" | "error" | "stopped"> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: number | undefined;
    const finish = (result: "ended" | "error" | "stopped") => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearInterval(timer);
      resolve(result);
    };
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      finish("ended");
    };
    audio.onerror = () => {
      if (currentAudio === audio) currentAudio = null;
      finish("error");
    };
    timer = window.setInterval(() => {
      if (seq !== speakSeq) {
        try {
          audio.pause();
        } catch {
          // already stopped
        }
        finish("stopped");
      }
    }, 150);
    void audio.play().catch(() => finish("error"));
  });
}

/**
 * Speak a line with the selected engine: AssemblyAI Text-to-Speech when an
 * action is available (falls back to the browser voice if it fails). Longer
 * replies are split into sentences, all requested up front so the first
 * sentence plays while the rest are still synthesizing.
 */
async function speakNow(text: string, persona: PersonaId, tts?: TtsSpeak) {
  lastSpokenText = text;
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
      requests.forEach((request) => request.catch(() => undefined));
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
async function speakText(text: string, persona: PersonaId, tts?: TtsSpeak) {
  stopSpeaking();
  await speakNow(text, persona, tts);
}

/** Queue a line behind whatever is currently being spoken (streamed replies). */
async function enqueueSpeech(text: string, persona: PersonaId, tts?: TtsSpeak) {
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

async function uploadBlob(
  generateUploadUrl: () => Promise<string>,
  blob: Blob,
): Promise<Id<"_storage">> {
  const url = await generateUploadUrl();
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  if (!response.ok) throw new Error(t("上传失败 ({0})", response.status));
  const { storageId } = (await response.json()) as {
    storageId: Id<"_storage">;
  };
  return storageId;
}

/* ---------- primitive visuals ---------- */

function Orb({
  size,
  pal = "pal-friend",
  className = "",
  children,
}: {
  size: number;
  pal?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`orb ${pal} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden={children ? undefined : true}
    >
      {children}
    </div>
  );
}

function MicIcon({ size = 26, color = "#101114" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill={color} />
      <path
        d="M5 11a7 7 0 0 0 14 0"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M12 18v3" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const stroke = {
  fill: "none",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** One hand-drawn glyph per persona, kept in the same 24px stroke style. */
function PersonaIcon({
  id,
  size = 20,
  color = "#101114",
}: {
  id: PersonaId;
  size?: number;
  color?: string;
}) {
  const base = { viewBox: "0 0 24 24", width: size, height: size, "aria-hidden": true };
  if (id === "friend") {
    return (
      <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
        <circle cx="8.2" cy="8.6" r="3.1" />
        <path d="M2.8 19.6c0-3 2.3-5.2 5.4-5.2s5.4 2.2 5.4 5.2" />
        <circle cx="16.6" cy="9.8" r="2.5" />
        <path d="M15.5 14.7c2.6 0 4.6 2 4.6 4.7" />
      </svg>
    );
  }
  if (id === "roast") {
    return (
      <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
        <circle cx="12" cy="12" r="8.6" />
        <path d="M7.3 9.3l2.7-1" />
        <circle cx="9.3" cy="11.4" r="0.85" fill={color} stroke="none" />
        <circle cx="14.7" cy="11.1" r="0.85" fill={color} stroke="none" />
        <path d="M8 15.2c2.7 1.7 5.8 1.4 7.9-1" />
      </svg>
    );
  }
  if (id === "commentator") {
    return (
      <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
        <rect x="9.6" y="3.2" width="4.8" height="8.6" rx="2.4" />
        <path d="M6.6 10.8a5.4 5.4 0 0 0 10.8 0" />
        <path d="M12 16.2v3.4" />
        <path d="M8.8 19.6h6.4" />
        <path d="M3.2 8.4a3 3 0 0 0 0 4.4" />
        <path d="M20.8 8.4a3 3 0 0 1 0 4.4" />
      </svg>
    );
  }
  return (
    <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
      <rect x="5" y="5" width="14" height="15.6" rx="2.4" />
      <rect x="9" y="3" width="6" height="3.6" rx="1.5" fill="#ffffff" />
      <path d="M8.8 12.8l2.3 2.3 4.3-4.6" />
    </svg>
  );
}

function FlagIcon({ size = 14, color = "#101114" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke={color} strokeWidth={1.9} aria-hidden="true">
      <path d="M6 21V4" />
      <path d="M6 5h11.6l-2.6 3.6 2.6 3.6H6" />
    </svg>
  );
}

function SparkleIcon({ size = 12, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={color} aria-hidden="true">
      <path d="M10.6 3.2l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8z" />
      <path d="M18.4 14.2l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" />
    </svg>
  );
}

function MemoryIcon({ size = 15, color = "#101114" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke={color} strokeWidth={1.7} aria-hidden="true">
      <rect x="7" y="7" width="10" height="10" rx="2.4" />
      <rect x="10.4" y="10.4" width="3.2" height="3.2" rx="0.8" />
      <path d="M10 3.6V7M14 3.6V7M10 17v3.4M14 17v3.4M3.6 10H7M3.6 14H7M17 10h3.4M17 14h3.4" />
    </svg>
  );
}

function ChevronDownIcon({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function CloseIcon({ size = 13 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <span
      className="orb pal-friend inline-block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

function Equalizer({ live }: { live: boolean }) {
  return (
    <div className={`eq ${live ? "is-live" : ""}`} aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => (
        <span key={index} style={{ animationDelay: `${index * 0.12}s` }} />
      ))}
    </div>
  );
}

/** The hero row of glowing orbs (like the voice AI landing pages).
 *  On narrow screens the outer pair is dropped and the rest shrinks. */
function OrbHero({ centerPal = "pal-friend", active }: { centerPal?: string; active?: boolean }) {
  const narrow = useIsNarrow();
  const sizes = narrow ? [56, 104, 60] : [64, 112, 176, 96, 56];
  const centerIndex = narrow ? 1 : 2;
  return (
    <div className="orb-grid gap-3 sm:gap-7" aria-hidden="true">
      {sizes.map((size, index) => {
        const isCenter = index === centerIndex;
        const isSide = !isCenter && Math.abs(index - centerIndex) === 1;
        return (
          <div key={index} className={isCenter ? "relative" : ""}>
            {isCenter && active && (
              <span className="orb-ring anim-ring absolute inset-0" />
            )}
            <Orb
              size={size}
              pal={isCenter ? centerPal : isSide ? "pal-friend" : "pal-commentator"}
              className={
                isCenter
                  ? "anim-orb"
                  : isSide
                    ? "opacity-95"
                    : "opacity-70 blur-[1px]"
              }
            >
              {isCenter ? (
                <span className="grid h-[38%] w-[38%] place-items-center rounded-full bg-white shadow-[0_8px_20px_-6px_rgba(16,17,20,.35)]">
                  <MicIcon size={Math.round(size * 0.19)} />
                </span>
              ) : null}
            </Orb>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- screen panel ---------- */

function ScreenPanel({
  sessionId,
  live,
  onToast,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  onToast: (message: string) => void;
}) {
  const generateUploadUrl = useMutation(api.sidecar.generateUploadUrl);
  const look = useAction(api.sidecar.look);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [cadenceIndex, setCadenceIndex] = useState<number>(2);
  const [capturing, setCapturing] = useState(false);
  // Privacy switch: stop every capture (button, cadence, desktop hotkey).
  const [watchingPaused, setWatchingPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = watchingPaused;
  // Signature of the last frame that was sent: auto-cadence captures skip the
  // upload when the screen looks the same (nothing changed → nothing to see).
  const lastSigRef = useRef<string | null>(null);
  // When the current unchanged screen was first noticed (for the stuck re-check).
  const sameSinceRef = useRef<number | null>(null);
  const [skippedSame, setSkippedSame] = useState(false);
  // When the last frame was uploaded (change-triggered capture compares to it).
  const lastSentAtRef = useRef(0);
  // Hourly look budget brake: when the server says the budget is spent, pause
  // auto captures for a few minutes and say so in the panel.
  const budgetUntilRef = useRef(0);
  const [budgetHit, setBudgetHit] = useState(false);
  // Present when running inside the Electron shell (electron/preload.cjs).
  const [desktop] = useState<DesktopBridge | null>(() => getDesktopBridge());

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  /**
   * Upload a screenshot blob and ask the agent to look at it. `auto` marks
   * cadence captures: those skip the upload when the frame looks the same as
   * the last one that was sent (the button and the desktop hotkey always send).
   */
  /**
   * Upload a screenshot blob and ask the agent to look at it. `auto` marks
   * cadence captures: those skip the upload when the frame looks the same as
   * the last one that was sent (the button and the desktop hotkey always
   * send). `note` carries "changed" for change-triggered captures.
   */
  const sendScreenshot = async (
    getBlob: () => Promise<Blob>,
    auto = false,
    noteArg?: string,
  ) => {
    if (busyRef.current || !live || pausedRef.current) return;
    // Budget brake: don't even grab/upload while the hour's looks are spent.
    if (auto && Date.now() < budgetUntilRef.current) return;
    busyRef.current = true;
    setCapturing(true);
    try {
      const blob = await getBlob();
      const sig = await frameSignature(blob);
      let note: string | undefined = noteArg;
      if (
        auto &&
        sig &&
        lastSigRef.current &&
        isNearDuplicate(sig, lastSigRef.current)
      ) {
        const now = Date.now();
        if (sameSinceRef.current === null) sameSinceRef.current = now;
        if (!stuckRecheckDue(sameSinceRef.current, now)) {
          setSkippedSame(true);
          return;
        }
        // The screen hasn't changed for two minutes: the user may be stuck.
        // Look once more anyway and let the model decide on a hint or a skip.
        note = "same-screen-2m";
        sameSinceRef.current = null;
      } else {
        sameSinceRef.current = null;
      }
      if (sig) lastSigRef.current = sig;
      setSkippedSame(false);
      const storageId = await uploadBlob(generateUploadUrl, blob);
      lastSentAtRef.current = Date.now();
      const res = await look({
        sessionId,
        storageId,
        ...(note ? { note } : {}),
      });
      if (res && res.overBudget) {
        budgetUntilRef.current = Date.now() + 5 * 60_000;
        setBudgetHit(true);
        onToast(t("这个小时看屏次数到上限了，先歇一会儿"));
      } else if (budgetHit) {
        setBudgetHit(false);
      }
    } catch (error) {
      onToast(t("抓屏失败：{0}", errorMessage(error)));
    } finally {
      busyRef.current = false;
      setCapturing(false);
    }
  };

  const captureFrame = async (auto = false, note?: string) => {
    if (busyRef.current || !live) return;
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) {
      onToast(t("先选择要分享的屏幕 / 标签页"));
      return;
    }
    await sendScreenshot(async () => {
      // 1024 wide is plenty for the vision model and a third lighter than 1280.
      const maxWidth = 1024;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas unavailable");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.72),
      );
      if (!blob) throw new Error(t("抓帧失败"));
      return blob;
    }, auto, note);
  };

  /** Electron: grab the primary screen via the main process (no picker). */
  const captureDesktop = async (auto = false, note?: string) => {
    if (!desktop) return;
    await sendScreenshot(async () => {
      const dataUrl = await desktop.capture();
      if (!dataUrl) throw new Error(t("没有拿到屏幕画面"));
      return await dataUrlToBlob(dataUrl);
    }, auto, note);
  };

  /** What the 「让它看一眼」 button and the auto cadence do in this shell. */
  const captureNow = (auto = false, note?: string) =>
    desktop ? captureDesktop(auto, note) : captureFrame(auto, note);

  const captureRef = useRef(captureNow);
  captureRef.current = captureNow;

  // Global hotkey / tray captures pushed from the Electron main process.
  useEffect(() => {
    if (!desktop || !live) return;
    return desktop.onCapture((dataUrl) => {
      if (pausedRef.current) return;
      void sendScreenshot(() => dataUrlToBlob(dataUrl));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, live]);

  const cadenceSeconds = CADENCES[cadenceIndex].seconds;
  useEffect(() => {
    // In the desktop shell capture works without sharing anything first.
    if (!live || cadenceSeconds === 0 || watchingPaused) return;
    if (!desktop && !sharing) return;
    const timer = setInterval(() => {
      void captureRef.current(true);
    }, cadenceSeconds * 1000);
    return () => clearInterval(timer);
  }, [desktop, sharing, live, cadenceSeconds, watchingPaused]);

  // Change-triggered capture (browser share): peek at the video every two
  // seconds and, when the screen changed noticeably, look right away instead
  // of waiting for the cadence tick. Quiet screens are never sent twice, so
  // this skips the "continuous viewing" cost while still noticing events.
  useEffect(() => {
    if (!live || cadenceSeconds === 0 || watchingPaused || !sharing) return;
    const timer = setInterval(() => {
      if (busyRef.current || pausedRef.current) return;
      if (Date.now() < budgetUntilRef.current) return;
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) return;
      const sig = peekVideoSignature(video);
      if (
        changeTriggered(
          lastSigRef.current,
          sig,
          Date.now() - lastSentAtRef.current,
        )
      ) {
        void captureRef.current(true, "changed");
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [sharing, live, cadenceSeconds, watchingPaused]);

  const startShare = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast(t("这个浏览器不支持屏幕共享，换 Chrome / Edge 试试"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 2 },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setSharing(true);
      lastSigRef.current = null;
      sameSinceRef.current = null;
      lastSentAtRef.current = 0;
      budgetUntilRef.current = 0;
      setBudgetHit(false);
      // Grab the first frame soon after sharing starts so the model has a
      // current screenshot even if the user never presses the button.
      setTimeout(() => void captureRef.current(false), 900);
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setSharing(false);
      });
    } catch (error) {
      onToast(t("没有拿到屏幕：{0}", errorMessage(error)));
    }
  };

  const stopShare = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    lastSigRef.current = null;
    sameSinceRef.current = null;
    lastSentAtRef.current = 0;
    setSharing(false);
  };

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold tracking-tight text-[#101114]">
            {t("屏幕感知")}
          </h2>
          <p className="mt-0.5 text-xs text-[#7c8088]">
            {desktop
              ? t("桌面版：直接抓主屏，无需选屏；全局热键 Ctrl+Shift+Space")
              : t("共享后每几秒自动抓拍，让它知道你在看什么")}
          </p>
        </div>
        {desktop ? (
          <span className="shrink-0 whitespace-nowrap rounded-full border border-[#c7d2fe] bg-indigo-50 px-2.5 py-1 text-[10px] font-semibold text-indigo-700">
            {t("桌面模式")}
          </span>
        ) : sharing ? (
          <button
            onClick={stopShare}
            className="btn-line shrink-0 whitespace-nowrap px-3.5 py-1.5 text-xs"
          >
            {t("停止共享")}
          </button>
        ) : (
          <button
            onClick={startShare}
            disabled={!live}
            className="btn-dark shrink-0 whitespace-nowrap px-4 py-2 text-xs"
          >
            {t("选择屏幕")}
          </button>
        )}
      </div>
      <div className="relative mt-4 aspect-video w-full overflow-hidden rounded-2xl border border-[#e3ddd2] bg-[#faf8f4]">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className={`h-full w-full object-contain ${sharing ? "" : "hidden"}`}
        />
        {sharing && !watchingPaused && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-[#101114]/85 px-2.5 py-1 text-[10px] font-semibold text-white">
            <span className="anim-breathe h-1.5 w-1.5 rounded-full bg-rose-400" />
            {t("共享中")}
          </span>
        )}
        {watchingPaused && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-[#101114]/85 px-2.5 py-1 text-[10px] font-semibold text-white">
            {t("已暂停看屏")}
          </span>
        )}
        {!sharing && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="flex items-end gap-1" aria-hidden="true">
              <span className="h-3 w-3 rounded-full bg-[#e9e3d8]" />
              <span className="h-6 w-6 rounded-full bg-[#ded7c9]" />
              <span className="h-9 w-9 rounded-full bg-[#d2cabb]" />
            </div>
            <p className="mt-1 text-sm font-medium text-[#4b4f57]">
              {desktop ? t("桌面版已就绪") : t("还没有共享屏幕")}
            </p>
            <p className="max-w-xs text-[11px] leading-relaxed text-[#8a867c]">
              {desktop
                ? t("点「让它看一眼」，或按 Ctrl+Shift+Space（托盘菜单也行）— 会直接抓主屏发给搭子")
                : t("点右上角「选择屏幕」，选整个屏幕、某个窗口或标签页；共享后会立刻抓第一帧")}
            </p>
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => void captureNow()}
          disabled={!live || capturing || watchingPaused}
          className="btn-dark px-4 py-2 text-sm"
        >
          {capturing ? t("它正在看…") : t("让它看一眼")}
        </button>
        <div
          className="flex items-center gap-1 rounded-full border border-[#e3ddd2] bg-white/70 p-1 text-[11px]"
          role="group"
          aria-label={t("自动抓拍频率")}
        >
          <span className="px-2 text-[#8a867c]">{t("自动")}</span>
          {CADENCES.map((cadence, index) => (
            <button
              key={cadence.label}
              onClick={() => setCadenceIndex(index)}
              disabled={!live}
              aria-pressed={cadenceIndex === index}
              className={`rounded-full px-2.5 py-1 font-medium transition ${
                cadenceIndex === index
                  ? "bg-[#101114] text-white"
                  : "text-[#6b6e76] hover:text-[#101114]"
              }`}
            >
              {cadence.seconds === 0 ? t("静默") : `${cadence.seconds}s`}
            </button>
          ))}
        </div>
        {budgetHit && (
          <span className="text-[11px] font-medium text-[#b45309]" aria-live="polite">
            {t("这个小时看屏额度用完了，先歇一会儿")}
          </span>
        )}
        {skippedSame && !capturing && (
          <span className="text-[11px] text-[#9a958a]" aria-live="polite">
            {t("画面没变，这次跳过")}
          </span>
        )}
        <button
          type="button"
          onClick={() => setWatchingPaused((paused) => !paused)}
          disabled={!live}
          aria-pressed={watchingPaused}
          className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-medium transition disabled:opacity-40 ${
            watchingPaused
              ? "border-[#101114] bg-[#101114] text-white"
              : "border-[#e3ddd2] bg-white text-[#4b4f57] hover:border-[#101114]"
          }`}
        >
          {watchingPaused ? t("继续看屏") : t("暂停看屏")}
        </button>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-[#9a958a]">
        {t("截图只存在你自己的 Convex 部署里，24 小时后自动删除，也可以随时暂停或清空；")}
        {" "}
        {desktop
          ? t("桌面版抓的是主屏，不会弹选择框。")
          : t("共享时浏览器顶部会显示提示。")}
      </p>
    </section>
  );
}

/* ---------- talk panel (push-to-talk + typing) ---------- */

function TalkPanel({
  sessionId,
  live,
  onToast,
  userId,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  onToast: (message: string) => void;
  userId?: Id<"users">;
}) {
  const generateUploadUrl = useMutation(api.sidecar.generateUploadUrl);
  const listen = useAction(api.voice.listen);
  const ask = useAction(api.sidecar.ask);
  const wantRecordingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  const sendText = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || sending) return;
    ensureNotifyPermission();
    setSending(true);
    try {
      await ask({ sessionId, text: trimmed });
      setText("");
    } catch (error) {
      onToast(t("发送失败：{0}", errorMessage(error)));
    } finally {
      setSending(false);
    }
  };

  const handleClip = async (blob: Blob) => {
    ensureNotifyPermission();
    setTranscribing(true);
    try {
      const storageId = await uploadBlob(generateUploadUrl, blob);
      const { text: transcript } = await listen({
        storageId,
        ...(userId ? { userId } : {}),
      });
      if (!transcript) {
        onToast(t("没听清你说了什么，再说一次？"));
        return;
      }
      await ask({ sessionId, text: transcript, spoken: true });
    } catch (error) {
      const message = errorMessage(error);
      if (message.includes("ASSEMBLYAI_NOT_CONFIGURED")) {
        onToast(t("语音输入还没配置 ASSEMBLYAI_API_KEY，先用下面的输入框打字。"));
      } else {
        onToast(t("语音识别失败：{0}", message));
      }
    } finally {
      setTranscribing(false);
    }
  };

  const beginTalk = async () => {
    if (!live || wantRecordingRef.current) return;
    wantRecordingRef.current = true;
    stopSpeaking();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!wantRecordingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        chunksRef.current = [];
        recorderRef.current = null;
        if (blob.size < 800) {
          onToast(t("说得太短啦，按住多说两句"));
          return;
        }
        void handleClip(blob);
      };
      recorder.start();
      setRecording(true);
    } catch (error) {
      wantRecordingRef.current = false;
      onToast(t("麦克风打不开：{0}", errorMessage(error)));
    }
  };

  const endTalk = () => {
    if (!wantRecordingRef.current) return;
    wantRecordingRef.current = false;
    setRecording(false);
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  useEffect(() => {
    return () => {
      wantRecordingRef.current = false;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
    };
  }, []);

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-bold tracking-tight text-[#101114]">
          {t("按住说话 · 或打字")}
        </h2>
        <span className="text-[11px] text-[#9a958a]">{t("AssemblyAI 听写")}</span>
      </div>
      <button
        type="button"
        disabled={!live || transcribing}
        onPointerDown={(event) => {
          event.preventDefault();
          void beginTalk();
        }}
        onPointerUp={endTalk}
        onPointerLeave={endTalk}
        onPointerCancel={endTalk}
        onKeyDown={(event) => {
          if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            void beginTalk();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === " " || event.key === "Enter") endTalk();
        }}
        className={`mt-3 w-full select-none rounded-full px-4 py-3.5 text-center text-sm font-semibold transition ${
          recording
            ? "bg-rose-600 text-white shadow-[0_14px_30px_-14px_rgba(225,29,72,.8)]"
            : "btn-line"
        } disabled:opacity-40`}
      >
        {transcribing ? (
          t("正在听写…")
        ) : recording ? (
          <span className="inline-flex items-center justify-center gap-2">
            <span className="anim-breathe inline-block h-2 w-2 rounded-full bg-white" aria-hidden="true" />
            {t("正在听你说…松开结束")}
          </span>
        ) : (
          <span className="inline-flex items-center justify-center gap-2">
            <MicIcon size={15} color="#101114" />
            {t("按住说话（松开发送）")}
          </span>
        )}
      </button>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void sendText(text);
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          disabled={!live || sending}
          placeholder={t("或者直接打字和它聊…")}
          className="field min-w-0 flex-1"
        />
        <button
          type="submit"
          disabled={!live || sending || !text.trim()}
          className="btn-dark px-4 py-2 text-sm"
        >
          {t("发送")}
        </button>
      </form>
      <p className="mt-3 text-[11px] text-[#9a958a]">
        {t("松手后它会带着最近的屏幕截图和记忆回你一句，并用语音念出来。")}
      </p>
    </section>
  );
}

/* ---------- chat feed ---------- */

/* ---------- voice style picker ---------- */

function VoicePicker({
  persona,
  userId,
}: {
  persona: PersonaId;
  userId?: Id<"users">;
}) {
  const rawTtsSpeak = useAction(api.tts.speak);
  const ttsSpeak: TtsSpeak = (args) =>
    rawTtsSpeak({ ...args, ...(userId ? { userId } : {}) });
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() =>
    availableVoices(),
  );
  const [prefs, setPrefs] = useState<VoicePrefs>(() => getVoicePrefs());
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const refresh = () => setVoices(availableVoices());
    refresh();
    window.speechSynthesis.addEventListener("voiceschanged", refresh);
    return () =>
      window.speechSynthesis.removeEventListener("voiceschanged", refresh);
  }, []);

  const update = (next: VoicePrefs) => {
    saveVoicePrefs(next);
    setPrefs(next);
  };

  const styleLabel =
    VOICE_STYLES.find((s) => s.id === prefs.style)?.label ?? t("自然");
  const chosenVoice = voices.find((v) => v.voiceURI === prefs.voiceURI);
  const lang = getLang();
  // What will actually be spoken: in English mode a Chinese-only voice is
  // swapped for the English default, so show that one as selected.
  const effective = ttsVoiceFor(lang, prefs);
  const aaiVoice =
    AAI_VOICES.find((v) => v.id === effective.voiceId) ?? AAI_VOICES[0];
  const pillLabel =
    prefs.engine === "assemblyai"
      ? `${aaiVoice.label.split(" · ")[0]} · TTS`
      : `${chosenVoice ? chosenVoice.name.replace(/ - .*$/, "") : t("浏览器声音")}`;

  const preview = async () => {
    if (previewing) return;
    setPreviewing(true);
    try {
      await speakText(t("你好呀，是这样的声音，还可以吗？"), persona, ttsSpeak);
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex max-w-[9rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4b4f57] transition hover:border-[#101114] sm:max-w-[12rem]"
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#101114]" />
        <span className="truncate">{`${pillLabel} · ${styleLabel}`}</span>
      </button>
      {open && (
        <div className="anim-fade absolute right-0 top-[calc(100%+8px)] z-30 w-[min(20rem,calc(100vw-2.5rem))] rounded-2xl border border-[#e3ddd2] bg-white p-3.5 shadow-[0_24px_50px_-20px_rgba(16,17,20,.35)]">
          <p className="text-[11px] font-semibold text-[#101114]">{t("朗读引擎")}</p>
          <div className="mt-1.5 flex gap-1.5">
            {(
              [
                { id: "assemblyai", label: "AssemblyAI TTS" },
                { id: "browser", label: t("浏览器语音") },
              ] as const
            ).map((engine) => (
              <button
                key={engine.id}
                type="button"
                onClick={() => update({ ...prefs, engine: engine.id })}
                aria-pressed={prefs.engine === engine.id}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  prefs.engine === engine.id
                    ? "bg-[#101114] text-white"
                    : "border border-[#e3ddd2] bg-white text-[#6b6e76] hover:text-[#101114]"
                }`}
              >
                {engine.label}
              </button>
            ))}
          </div>

          {prefs.engine === "assemblyai" ? (
            <>
              <p className="mt-3 text-[11px] font-semibold text-[#101114]">
                {t("声音")}
                <span className="ml-1 font-normal text-[#9a958a]">
                  {t("AssemblyAI 文本转语音")}
                </span>
              </p>
              <select
                value={effective.voiceId}
                onChange={(event) =>
                  update({ ...prefs, aaiVoice: event.target.value })
                }
                aria-label={t("选择 AssemblyAI 声音")}
                className="mt-1.5 w-full rounded-xl border border-[#ddd6ca] bg-white px-2.5 py-1.5 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
              >
                {voicesForLang(lang).map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#9a958a]">
                {t("更多声音可以在 AssemblyAI 控制台的 Text to Speech 库里找到；告诉我想要的，我加进列表。")}
              </p>
            </>
          ) : (
            <>
              <p className="mt-3 text-[11px] font-semibold text-[#101114]">
                {t("声音")}
                <span className="ml-1 font-normal text-[#9a958a]">{t("由浏览器提供")}</span>
              </p>
              <select
                value={prefs.voiceURI}
                onChange={(event) =>
                  update({ ...prefs, voiceURI: event.target.value })
                }
                aria-label={t("选择朗读声音")}
                className="mt-1.5 w-full rounded-xl border border-[#ddd6ca] bg-white px-2.5 py-1.5 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
              >
                <option value="">{t("自动（优先中文声音）")}</option>
                {voices.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} · {voice.lang}
                  </option>
                ))}
              </select>
              {voices.length === 0 && (
                <p className="mt-1.5 text-[11px] text-[#9a958a]">
                  {t("这个浏览器还没报告可用声音，先点「试听一句」看看。")}
                </p>
              )}
            </>
          )}

          <p className="mt-3 text-[11px] font-semibold text-[#101114]">
            {t("风格")}
            <span className="ml-1 font-normal text-[#9a958a]">
              {prefs.engine === "assemblyai" ? t("调整播放速度") : t("语速 / 音调")}
            </span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {VOICE_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                onClick={() => update({ ...prefs, style: style.id })}
                aria-pressed={prefs.style === style.id}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  prefs.style === style.id
                    ? "bg-[#101114] text-white"
                    : "border border-[#e3ddd2] bg-white text-[#6b6e76] hover:text-[#101114]"
                }`}
              >
                {style.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={previewing}
            onClick={() => void preview()}
            className="mt-3 w-full rounded-full border border-[#e3ddd2] bg-white px-3 py-1.5 text-xs font-medium text-[#101114] transition hover:border-[#101114] disabled:opacity-50"
          >
            {previewing ? t("正在合成…") : t("试听一句")}
          </button>
        </div>
      )}
    </div>
  );
}

/** Ring drawn over a screenshot at the normalized box the remark points at. */
function FocusRing({
  focus,
  className = "",
}: {
  focus: FocusBox;
  className?: string;
}) {
  return (
    <span
      className={`pointer-events-none absolute rounded-full border-[3px] border-rose-500 shadow-[0_0_0_3px_rgba(244,63,94,0.25)] ${className}`}
      style={{
        left: `${focus.x * 100}%`,
        top: `${focus.y * 100}%`,
        width: `${focus.w * 100}%`,
        height: `${focus.h * 100}%`,
      }}
      aria-hidden="true"
    />
  );
}

/**
 * A screenshot attached to a remark. Shows the box the remark points at, can
 * be zoomed, and (in the desktop app) can be pointed at on the real screen.
 */
function RemarkShot({
  url,
  focus,
  text,
  ringColor,
}: {
  url: string;
  focus?: FocusBox;
  text: string;
  ringColor?: string;
}) {
  const [zoom, setZoom] = useState(false);
  const [desktop] = useState<DesktopBridge | null>(() => getDesktopBridge());
  const canPoint = Boolean(desktop?.point && focus);
  return (
    <>
      <span className="relative mt-2.5 inline-flex flex-wrap items-start gap-2">
        <button
          type="button"
          onClick={() => setZoom(true)}
          className="relative block cursor-zoom-in"
          title={t("点开看大图")}
          aria-label={t("放大这张屏幕截图")}
        >
          <img
            src={url}
            alt={t("当时的屏幕")}
            className="block h-auto max-h-40 w-auto max-w-full rounded-xl border border-[#e3ddd2] transition hover:border-[#101114]"
          />
          {focus && <FocusRing focus={focus} className={zoom ? "" : "anim-breathe"} />}
        </button>
        {canPoint && (
          <button
            type="button"
            onClick={() => desktop?.point?.(focus as FocusBox, text, ringColor)}
            className="rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:border-rose-400"
          >
            {t("在屏幕上指出来")}
          </button>
        )}
      </span>
      {zoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101114]/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t("屏幕截图放大")}
          onClick={() => setZoom(false)}
        >
          <div className="flex max-h-full max-w-full flex-col items-center gap-3">
            <div className="relative">
              <img
                src={url}
                alt={t("当时的屏幕（放大）")}
                className="max-h-[82vh] max-w-[92vw] rounded-2xl border border-white/20 object-contain shadow-2xl"
              />
              {focus && <FocusRing focus={focus} className="border-[5px]" />}
            </div>
            {focus && (
              <p className="max-w-[92vw] rounded-full bg-black/65 px-4 py-1.5 text-center text-sm text-white">
                {text}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setZoom(false)}
            className="absolute right-5 top-5 grid h-9 w-9 place-items-center rounded-full bg-white/90 text-[#101114]"
            aria-label={t("关闭")}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      )}
    </>
  );
}

function RemarkCard({
  remark,
  snapshotUrl,
  persona,
}: {
  remark: Doc<"remarks"> & { snapshotUrl?: string | null };
  snapshotUrl?: string | null;
  persona: PersonaId;
}) {
  if (remark.role === "user") {
    return (
      <div className="anim-rise flex justify-end">
        <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-[#101114] px-4 py-2.5 text-sm leading-relaxed text-white">
          {remark.text}
        </div>
      </div>
    );
  }
  const isError = remark.text.startsWith("⚠️");
  const isSummary = remark.kind === "summary";
  const isProactive = remark.kind === "proactive";
  // Error lines are kept in the data with a warning marker; show them cleanly.
  const displayText = isError ? remark.text.replace(/^⚠️\s*/, "") : remark.text;
  const bubbleClass = isError
    ? "border-amber-300/70 bg-amber-50 text-amber-900"
    : isSummary
      ? "border-emerald-300/70 bg-emerald-50 text-emerald-950"
      : isProactive
        ? "border-violet-300/70 bg-violet-50 text-violet-950"
        : "border-[#e7e2d8] bg-white text-[#101114]";
  const chip =
    "rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b6e76]";
  return (
    <div className="anim-rise flex gap-2.5">
      <div className="mt-0.5 shrink-0">
        <Orb size={30} pal={PERSONA_PAL[persona]}>
          {isSummary ? <FlagIcon size={13} /> : <PersonaIcon id={persona} size={15} />}
        </Orb>
      </div>
      <div
        className={`min-w-0 flex-1 rounded-3xl rounded-tl-lg border px-4 py-2.5 text-sm ${bubbleClass}`}
      >
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          {remark.kind === "greeting" && <span className={chip}>{t("开场")}</span>}
          {remark.kind === "reply" && <span className={chip}>{t("接话")}</span>}
          {isError && (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {t("出错了")}
            </span>
          )}
          {isProactive && (
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
              <SparkleIcon size={10} />
              {t("主动搭话")}
            </span>
          )}
          {isSummary && (
            <span className="rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
              {t("这场小结")}
            </span>
          )}
          {remark.intent === "ask" && (
            <span className="rounded-full border border-sky-300 bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
              {t("提问")}
            </span>
          )}
          {remark.intent === "hint" && (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {t("提示")}
            </span>
          )}
          {remark.score !== undefined && !isError && (
            <span className="mono rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {t("打分 {0}/10", remark.score)}
            </span>
          )}
          {remark.tags?.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[#f1ede5] px-2 py-0.5 text-[10px] text-[#6b6e76]"
            >
              #{tag}
            </span>
          ))}
        </div>
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
          {displayText}
        </p>
        {snapshotUrl && (
          <RemarkShot
            url={snapshotUrl}
            focus={(remark as { focus?: FocusBox }).focus}
            text={displayText}
            ringColor={PERSONA_RING[persona]}
          />
        )}
      </div>
    </div>
  );
}

function Feed({
  session,
  onToast,
}: {
  session: Doc<"sessions">;
  onToast: (message: string) => void;
}) {
  const live = session.status === "live";
  const rawTtsSpeak = useAction(api.tts.speak);
  // Book synthesized speech to this session's user (usage stats).
  const ttsSpeak: TtsSpeak = (args) =>
    rawTtsSpeak({
      ...args,
      ...(session.userId ? { userId: session.userId } : {}),
    });
  const remarks = useQuery(api.sidecar.listRemarks, {
    sessionId: session._id,
  });
  const snapshots = useQuery(api.sidecar.listSnapshots, {
    sessionId: session._id,
  });
  const [term, setTerm] = useState("");
  const searchResults = useQuery(
    api.sidecar.findRemarks,
    term.trim() ? { sessionId: session._id, term: term.trim() } : "skip",
  );
  const [muted, setMuted] = useState(false);
  const spokenRef = useRef<{
    sessionId: string | null;
    lastCreatedAt: number;
  }>({ sessionId: null, lastCreatedAt: 0 });
  // Per remark: how many characters were already handed to the voice (a
  // streamed reply grows sentence by sentence), and which ones were announced.
  const spokenCharsRef = useRef<Map<string, number>>(new Map());
  const announcedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!remarks) return;
    const state = spokenRef.current;
    if (state.sessionId !== session._id) {
      // Opening a conversation that already has history: treat what is already
      // there as read, so only lines arriving from now on are spoken aloud.
      state.sessionId = session._id;
      state.lastCreatedAt = remarks.reduce(
        (max, remark) => Math.max(max, remark.createdAt),
        0,
      );
      spokenCharsRef.current = new Map(
        remarks.map((remark) => [remark._id, remark.text.length]),
      );
      announcedRef.current = new Set(remarks.map((remark) => remark._id));
      return;
    }
    const fresh = new Set<string>();
    for (const remark of remarks) {
      if (remark.createdAt > state.lastCreatedAt) {
        state.lastCreatedAt = remark.createdAt;
        fresh.add(remark._id);
      }
    }
    if (!live || muted) return;
    for (const remark of remarks) {
      if (remark.role !== "agent" || remark.text.startsWith("⚠️")) continue;
      const streaming = (remark as { streaming?: boolean }).streaming === true;
      // While a reply is still streaming, only complete sentences are safe to
      // read out; the rest arrives with later patches of the same remark.
      const speakable = streaming ? sentencePrefix(remark.text) : remark.text;
      const spoken = spokenCharsRef.current.get(remark._id) ?? 0;
      if (speakable.length > spoken) {
        const delta = speakable.slice(spoken);
        spokenCharsRef.current.set(remark._id, speakable.length);
        if (fresh.has(remark._id) && !streaming && remark.kind === "reply") {
          // An answer to what the user just said jumps the queue (and stops
          // whatever was on air). Screen remarks, proactive lines and cards
          // wait for the current line to finish instead of cutting it off.
          void speakText(delta, session.persona, ttsSpeak);
        } else {
          void enqueueSpeech(delta, session.persona, ttsSpeak);
        }
      }
      if (!streaming && !announcedRef.current.has(remark._id)) {
        announcedRef.current.add(remark._id);
        // Desktop app: draw a ring on the real screen where the remark points.
        const focus = (remark as { focus?: FocusBox }).focus;
        if (focus) {
          getDesktopBridge()?.point?.(
            focus,
            remark.text,
            PERSONA_RING[session.persona],
          );
        }
        notifyBackground(remark.text);
      }
    }
  }, [remarks, session._id, session.persona, live, muted]);

  useEffect(() => {
    if (!term.trim() || !searchResults) return;
    if (searchResults.length === 0) onToast(t("没找到说到这个词的点评"));
  }, [term, searchResults, onToast]);

  const snapshotUrls = new Map<string, string | null>();
  for (const snapshot of snapshots ?? []) {
    snapshotUrls.set(snapshot._id, snapshot.url);
  }

  const shown = term.trim()
    ? [...(searchResults ?? [])].sort((a, b) => a.createdAt - b.createdAt)
    : (remarks ?? []);
  const regenerate = useMutation(api.sidecar.regenerateLastReply);
  const [regenerating, setRegenerating] = useState(false);
  const totalScore = (remarks ?? []).filter(
    (remark) => remark.role === "agent" && remark.score !== undefined,
  );
  const lastRemark = (remarks ?? [])[(remarks ?? []).length - 1];
  const waitingReply = Boolean(live && !term.trim() && lastRemark?.role === "user");
  const latestActivity = (snapshots ?? []).find(
    (snapshot) => (snapshot as { activity?: string }).activity,
  ) as { activity?: string } | undefined;

  return (
    <section className="card flex min-h-0 flex-col p-5 sm:p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
        <div className="flex shrink-0 items-center gap-2">
          <h2 className="whitespace-nowrap text-[15px] font-bold tracking-tight text-[#101114]">
            {live ? t("实时聊天") : t("聊天记录")}
          </h2>
          {live && (
            <span className="anim-breathe h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {live && (
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                if (next) stopSpeaking();
              }}
              className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                muted
                  ? "border-[#e3ddd2] bg-white text-[#8a867c]"
                  : "border-[#101114]/20 bg-[#101114] text-white"
              }`}
            >
              {muted ? t("已静音") : t("自动朗读")}
            </button>
          )}
          {live && <VoicePicker persona={session.persona} userId={session.userId} />}
          {totalScore.length > 0 && (
            <span className="hidden whitespace-nowrap text-[11px] text-[#9a958a] sm:inline">
              {t("{0} 条点评", totalScore.length)}
            </span>
          )}
        </div>
      </div>
      <input
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        placeholder={t("搜索这场里说过的词…")}
        aria-label={t("搜索这场里说过的词…")}
        className="field mb-3"
      />
      <div className="scroll-thin flex max-h-[30rem] min-h-[17rem] flex-col gap-3.5 overflow-y-auto pr-1.5">
        {shown.length === 0 && (
          <div className="my-auto flex flex-col items-center gap-3 text-center">
            <div className="orb-grid" aria-hidden="true">
              <Orb size={52} pal="pal-friend" className="anim-orb" />
              <Orb size={30} pal="pal-commentator" />
              <Orb size={38} pal="pal-roast" />
            </div>
            <p className="max-w-xs text-sm text-[#7c8088]">
              {term.trim()
                ? t("没有匹配的话。")
                : live
                  ? t("说句话，或者把屏幕分享给它看 —— 它会开口的。")
                  : t("这一场没有留下什么话。")}
            </p>
          </div>
        )}
        {shown.map((remark) => {
          // Remarks from listRemarks carry their own snapshot URL; search hits
          // fall back to the snapshot strip map.
          const direct = (remark as { snapshotUrl?: string | null })
            .snapshotUrl;
          return (
            <RemarkCard
              key={remark._id}
              remark={remark}
              persona={session.persona}
              snapshotUrl={
                direct ??
                (remark.snapshotId
                  ? snapshotUrls.get(remark.snapshotId)
                  : undefined)
              }
            />
          );
        })}
        {waitingReply && (
          <div className="anim-fade flex items-center gap-2.5">
            <Orb size={30} pal={PERSONA_PAL[session.persona]}>
              <PersonaIcon id={session.persona} size={15} />
            </Orb>
            <span className="inline-flex items-center gap-1.5 rounded-3xl rounded-tl-lg border border-[#e7e2d8] bg-white px-4 py-2.5 text-sm text-[#7c8088]">
              <span className="anim-breathe inline-block h-1.5 w-1.5 rounded-full bg-[#101114]" />
              {t("正在想怎么回你…")}
            </span>
          </div>
        )}
        {live && !term.trim() && !waitingReply && lastRemark?.role === "agent" && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={regenerating}
              onClick={async () => {
                if (regenerating) return;
                setRegenerating(true);
                try {
                  await regenerate({ sessionId: session._id });
                } catch (error) {
                  onToast(t("重说失败：{0}", errorMessage(error)));
                } finally {
                  setRegenerating(false);
                }
              }}
              className="rounded-full border border-[#e3ddd2] bg-white px-3 py-1 text-[11px] font-medium text-[#6b6e76] transition hover:border-[#101114] hover:text-[#101114] disabled:opacity-40"
            >
              {regenerating ? t("正在重说…") : t("不满意？让它重说一遍")}
            </button>
          </div>
        )}
      </div>
      {snapshots && snapshots.length > 0 && (
        <div className="mt-4 flex items-center gap-2 overflow-x-auto border-t border-[#ece7dd] pt-3">
          <span className="shrink-0 text-[11px] text-[#9a958a]">
            {latestActivity?.activity
              ? t("它看出你在：{0} · 它看过的 {1} 张屏幕", latestActivity.activity, snapshots.length)
              : t("它看过的 {0} 张屏幕", snapshots.length)}
          </span>
          {snapshots.map((snapshot) =>
            snapshot.url ? (
              <a
                key={snapshot._id}
                href={snapshot.url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0"
              >
                <img
                  src={snapshot.url}
                  alt={t("屏幕快照")}
                  className="h-12 w-20 rounded-lg border border-[#e3ddd2] object-cover transition hover:border-[#101114]"
                />
              </a>
            ) : null,
          )}
        </div>
      )}
    </section>
  );
}

/* ---------- memories ---------- */

function MemoriesPanel({
  userId,
  onCleared,
}: {
  userId: Id<"users">;
  onCleared?: () => void;
}) {
  const memories = useQuery(api.sidecar.listMemories, { userId });
  const deleteMemory = useMutation(api.sidecar.deleteMemory);
  const updateMemory = useMutation(api.sidecar.updateMemory);
  const clearMyData = useMutation(api.sidecar.clearMyData);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<Id<"memories"> | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const addMemory = useMutation(api.sidecar.addMemory);
  const [newMemory, setNewMemory] = useState("");
  const [addingMemory, setAddingMemory] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const list = memories ?? [];
  const kindLabel = (kind: string) =>
    kind === "event" ? t("事件") : kind === "preference" ? t("偏好") : t("事实");
  const kindColor = (kind: string) =>
    kind === "event"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : kind === "preference"
        ? "border-violet-200 bg-violet-50 text-violet-700"
        : "border-sky-200 bg-sky-50 text-sky-700";
  return (
    <section className="card p-5 sm:p-6">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div className="flex items-center gap-3">
          <Orb size={30} pal="pal-friend">
            <MemoryIcon size={15} />
          </Orb>
          <div>
            <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-[#101114]">
              {t("它记得的你")}
              <span className="mono rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#6b6e76]">
                {list.length}
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-[#7c8088]">
              {t("聊过的事会被记下来，可以随时删掉")}
            </p>
          </div>
        </div>
        <span
          className={`text-[#8a867c] transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <ChevronDownIcon size={15} />
        </span>
      </button>
      {open && (
        <div className="mt-4 flex flex-col gap-2">
          <form
            className="flex items-center gap-1.5"
            onSubmit={async (event) => {
              event.preventDefault();
              if (addingMemory) return;
              const text = newMemory.trim();
              if (!text) return;
              setAddingMemory(true);
              try {
                await addMemory({ userId, text });
                setNewMemory("");
              } finally {
                setAddingMemory(false);
              }
            }}
          >
            <input
              value={newMemory}
              onChange={(event) => setNewMemory(event.target.value)}
              maxLength={200}
              aria-label={t("手动记一条")}
              placeholder={t("手动让它记住一件事（比如：我对花生过敏）")}
              className="field min-w-0 flex-1 !rounded-xl !px-3 !py-1.5 !text-xs"
            />
            <button
              type="submit"
              disabled={addingMemory || !newMemory.trim()}
              className="shrink-0 rounded-full border border-[#e3ddd2] bg-white px-3 py-1.5 text-[11px] font-medium text-[#101114] transition hover:border-[#101114] disabled:opacity-40"
            >
              {addingMemory ? "…" : t("记一条")}
            </button>
          </form>
          {list.length === 0 && (
            <p className="rounded-2xl border border-dashed border-[#ddd6ca] px-3 py-4 text-center text-xs text-[#8a867c]">
              {t("还没有记忆。聊聊你自己，它会慢慢记住。")}
            </p>
          )}
          {list.map((memory) =>
            editingId === memory._id ? (
              <form
                key={memory._id}
                className="flex items-start gap-2.5 rounded-2xl border border-[#101114] bg-white px-3 py-2 text-xs text-[#22252b]"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (savingEdit) return;
                  const next = editDraft.trim();
                  if (!next) return;
                  setSavingEdit(true);
                  void updateMemory({ memoryId: memory._id, text: next })
                    .then(() => {
                      setEditingId(null);
                    })
                    .finally(() => setSavingEdit(false));
                }}
              >
                <span
                  className={`mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${kindColor(memory.kind)}`}
                >
                  {kindLabel(memory.kind)}
                </span>
                <input
                  autoFocus
                  value={editDraft}
                  onChange={(event) => setEditDraft(event.target.value)}
                  maxLength={200}
                  aria-label={t("修改这条记忆")}
                  className="min-w-0 flex-1 rounded-lg border border-[#ddd6ca] bg-white px-2 py-1 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingEdit || !editDraft.trim()}
                  className="shrink-0 rounded-full bg-[#101114] px-2 py-0.5 text-[10px] font-medium text-white disabled:opacity-40"
                >
                  {savingEdit ? "…" : t("保存")}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="shrink-0 rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b6e76]"
                >
                  {t("取消")}
                </button>
              </form>
            ) : (
              <div
                key={memory._id}
                className="flex items-start gap-2.5 rounded-2xl border border-[#ece7dd] bg-white px-3 py-2 text-xs text-[#22252b]"
              >
                <span
                  className={`mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${kindColor(memory.kind)}`}
                >
                  {kindLabel(memory.kind)}
                </span>
                <span className="min-w-0 flex-1 break-words leading-relaxed">
                  {memory.text}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditDraft(memory.text);
                    setEditingId(memory._id);
                  }}
                  className="shrink-0 rounded-full px-1.5 text-[10px] text-[#8a867c] transition hover:text-[#101114]"
                  title={t("改一下这条")}
                  aria-label={t("改一下这条记忆")}
                >
                  {t("改")}
                </button>
                <button
                  onClick={() => void deleteMemory({ memoryId: memory._id })}
                  className="shrink-0 text-[#b3ac9e] transition hover:text-rose-600"
                  title={t("忘掉这条")}
                  aria-label={t("忘掉这条记忆")}
                >
                  <CloseIcon size={13} />
                </button>
              </div>
            ),
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#ece7dd] pt-3">
            <span className="text-[10px] leading-relaxed text-[#9a958a]">
              {t("截图 24 小时后自动删除；也可以一键清空所有对话、截图、记忆和话题")}
            </span>
            {confirmingClear ? (
              <span className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => {
                    setClearing(true);
                    void clearMyData({ userId })
                      .then(() => {
                        setClearing(false);
                        setConfirmingClear(false);
                        onCleared?.();
                      })
                      .catch(() => setClearing(false));
                  }}
                  className="shrink-0 rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-700 disabled:opacity-50"
                >
                  {clearing ? t("正在清空…") : t("确定清空")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  className="rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76]"
                >
                  {t("取消")}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                className="shrink-0 rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:border-rose-400"
              >
                {t("清空我的全部数据")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------- voice studio ---------- */

type VoiceStatus = "idle" | "connecting" | "listening";

const ASSEMBLYAI_WS_URL = "wss://streaming.assemblyai.com/v3/ws";
const VOICE_SAMPLE_RATE = 16000;

/**
 * Real-time voice conversation: mic → 16 kHz PCM → AssemblyAI streaming
 * WebSocket → finalized turns go to `ask` → the agent replies and the feed
 * speaks it. Talking over the agent cancels its speech (barge-in).
 */
function VoiceChatPanel({
  sessionId,
  live,
  persona,
  onToast,
  autoStart,
  userId,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  persona: PersonaId;
  onToast: (message: string) => void;
  userId?: Id<"users">;
  /** Came here via “语音开聊”: start listening as soon as the panel mounts. */
  autoStart?: boolean;
}) {
  const fetchStreamingToken = useAction(api.voice.streamingToken);
  const ask = useAction(api.sidecar.ask);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [caption, setCaption] = useState("");
  const [heardCount, setHeardCount] = useState(0);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      stopRef.current?.();
    };
  }, []);

  const start = async () => {
    if (status !== "idle") return;
    ensureNotifyPermission();
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast(t("这个浏览器拿不到麦克风，换 Chrome / Edge 试试"));
      return;
    }
    setStatus("connecting");
    setCaption("");
    setHeardCount(0);
    try {
      const { token } = await fetchStreamingToken({
        ...(userId ? { userId } : {}),
      });
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      const params = new URLSearchParams({
        token,
        sample_rate: String(VOICE_SAMPLE_RATE),
        encoding: "pcm_s16le",
        speech_model: "assemblyai-stt-3-7-realtime-agent",
      });
      const ws = new WebSocket(`${ASSEMBLYAI_WS_URL}?${params.toString()}`);
      ws.binaryType = "arraybuffer";

      const sentTurns = new Set<number>();
      let stopped = false;
      let pendingChunks: Int16Array[] = [];
      let pendingSamples = 0;
      const FLUSH_SAMPLES = 1600; // 100 ms at 16 kHz

      const teardown = () => {
        if (stopped) return;
        stopped = true;
        try {
          processor.onaudioprocess = null;
          processor.disconnect();
          source.disconnect();
          silentGain.disconnect();
        } catch {
          // already disconnected
        }
        stream.getTracks().forEach((track) => track.stop());
        void audioCtx.close().catch(() => undefined);
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: "Terminate" }));
          } catch {
            // socket closing
          }
        }
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // already closed
        }
        stopRef.current = null;
      };
      stopRef.current = teardown;

      processor.onaudioprocess = (event) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const input = event.inputBuffer.getChannelData(0);
        const pcm = downsampleToInt16(input, audioCtx.sampleRate, VOICE_SAMPLE_RATE);
        if (pcm.length === 0) return;
        pendingChunks.push(pcm);
        pendingSamples += pcm.length;
        if (pendingSamples >= FLUSH_SAMPLES) {
          const merged = new Int16Array(pendingSamples);
          let offset = 0;
          for (const chunk of pendingChunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          pendingChunks = [];
          pendingSamples = 0;
          ws.send(merged.buffer);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            transcript?: string;
            end_of_turn?: boolean;
            turn_order?: number;
          };
          if (msg.type === "Begin") {
            setStatus("listening");
          } else if (msg.type === "SpeechStarted") {
            // Barge-in: the user started talking, so stop the agent's voice.
            stopSpeaking();
          } else if (msg.type === "Turn") {
            if (typeof msg.transcript === "string") setCaption(msg.transcript);
            if (
              msg.end_of_turn &&
              typeof msg.transcript === "string" &&
              msg.transcript.trim()
            ) {
              const order = typeof msg.turn_order === "number" ? msg.turn_order : -1;
              if (!sentTurns.has(order)) {
                sentTurns.add(order);
                if (isSelfEcho(msg.transcript)) {
                  // The mic picked up the agent's own voice: don't reply to it.
                  setCaption(t("（听到的是我自己的声音，已忽略）"));
                } else {
                  setHeardCount((count) => count + 1);
                  void ask({
                    sessionId,
                    text: msg.transcript.trim(),
                    spoken: true,
                  }).catch((error) => onToast(t("发送失败：{0}", errorMessage(error))));
                }
              }
            }
          } else if (msg.type === "Termination") {
            teardown();
            setStatus("idle");
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onerror = () => {
        onToast(t("语音连接出错了，检查一下麦克风和网络再试"));
      };
      ws.onclose = () => {
        teardown();
        setStatus("idle");
      };
    } catch (error) {
      const message = errorMessage(error);
      onToast(
        message.includes("ASSEMBLYAI_NOT_CONFIGURED")
          ? t("语音对话还没配置 ASSEMBLYAI_API_KEY")
          : t("开启语音对话失败：{0}", message),
      );
      setStatus("idle");
    }
  };

  const stop = () => {
    stopRef.current?.();
    setStatus("idle");
    stopSpeaking();
  };

  // Ending the conversation stops the microphone stream too.
  useEffect(() => {
    if (live) return;
    stopRef.current?.();
    setStatus("idle");
    stopSpeaking();
  }, [live]);

  // One-click voice: when the user came here via “语音开聊”, start listening.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStartedRef.current || !live) return;
    autoStartedRef.current = true;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, live]);

  const statusText =
    status === "listening"
      ? t("正在听")
      : status === "connecting"
        ? t("连接中")
        : t("未开启");
  const listening = status === "listening";

  return (
    <section className="card overflow-hidden p-6 sm:p-8">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="relative grid place-items-center">
          {listening && (
            <>
              <span className="orb-ring anim-ring absolute inset-0" />
              <span
                className="orb-ring anim-ring absolute inset-0"
                style={{ animationDelay: "0.6s" }}
              />
            </>
          )}
          <Orb size={112} pal={PERSONA_PAL[persona]} className={listening ? "anim-orb" : ""}>
            <span className="grid h-[36%] w-[36%] place-items-center rounded-full bg-white shadow-[0_8px_20px_-6px_rgba(16,17,20,.35)]">
              <MicIcon size={22} />
            </span>
          </Orb>
        </div>
        <div>
          <div className="flex items-center justify-center gap-2">
            <h2 className="display text-2xl sm:text-[28px]">{t("语音对话")}</h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                listening
                  ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                  : status === "connecting"
                    ? "border-amber-300 bg-amber-50 text-amber-700"
                    : "border-[#e3ddd2] bg-white text-[#8a867c]"
              }`}
            >
              {listening && (
                <span className="anim-breathe h-1.5 w-1.5 rounded-full bg-emerald-500" />
              )}
              {statusText}
            </span>
          </div>
          <p className="mt-1.5 text-sm text-[#5b5e66] sm:text-[15px]">
            {caption
              ? `“${caption}”`
              : listening
                ? t("在听，说点什么吧…")
                : status === "connecting"
                  ? t("正在连上耳朵…")
                  : t("点下面的按钮，直接开口和它说话。")}
          </p>
          <p className="mt-1 text-[11px] text-[#9a958a]">
            {t("已听到 {0} 句 · 实时识别 AssemblyAI · 你一开口就会打断它 · 外放建议戴耳机", heardCount)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {status === "idle" ? (
            <button
              onClick={() => void start()}
              disabled={!live}
              className="btn-dark px-7 py-3 text-sm"
            >
              <MicIcon size={16} color="#ffffff" />
              {t("开始语音对话")}
            </button>
          ) : (
            <>
              <Equalizer live={listening} />
              <button onClick={stop} className="btn-red px-6 py-3 text-sm">
                {status === "connecting" ? t("取消") : t("结束语音")}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------- session view ---------- */

function SessionView({
  sessionId,
  onBack,
  onToast,
  autoVoice,
}: {
  sessionId: Id<"sessions">;
  onBack: () => void;
  onToast: (message: string) => void;
  autoVoice?: boolean;
}) {
  const session = useQuery(api.sidecar.getSession, { sessionId });
  const endSession = useMutation(api.sidecar.endSession);
  const setPersona = useMutation(api.sidecar.setPersona);
  const renameSession = useMutation(api.sidecar.renameSession);
  const suggestNow = useAction(api.proactive.suggestNow);
  const [switchingPersona, setSwitchingPersona] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const [ending, setEnding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  if (session === undefined) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-3 text-sm text-[#7c8088]">
        <span className="anim-breathe h-2 w-2 rounded-full bg-[#101114]" />
        {t("加载中…")}
      </div>
    );
  }
  if (session === null) {
    return (
      <div className="p-10 text-center text-sm text-[#5b5e66]">
        <p>{t("找不到这场会话。")}</p>
        <button onClick={onBack} className="mt-3 underline">
          {t("回到首页")}
        </button>
      </div>
    );
  }
  const live = session.status === "live";
  const meta = PERSONA_BY_ID[session.persona];
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 pb-24 pt-6 sm:px-6">
      <div className="anim-rise flex flex-wrap items-center gap-x-3 gap-y-2">
        <button onClick={onBack} className="btn-line px-3.5 py-1.5 text-xs">
          {t("← 返回")}
        </button>
        {editingTitle ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={async (event) => {
              event.preventDefault();
              if (savingTitle) return;
              const next = titleDraft.trim();
              if (!next) return;
              setSavingTitle(true);
              try {
                await renameSession({ sessionId, title: next });
                setEditingTitle(false);
              } catch (error) {
                onToast(t("改标题失败：{0}", errorMessage(error)));
              } finally {
                setSavingTitle(false);
              }
            }}
          >
            <input
              autoFocus
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              maxLength={40}
              aria-label={t("对话标题")}
              className="w-56 rounded-xl border border-[#101114] bg-white px-2.5 py-1 text-lg font-bold text-[#101114] focus:outline-none"
            />
            <button
              type="submit"
              disabled={savingTitle || !titleDraft.trim()}
              className="rounded-full bg-[#101114] px-3 py-1 text-[11px] font-medium text-white disabled:opacity-40"
            >
              {savingTitle ? "…" : t("保存")}
            </button>
            <button
              type="button"
              onClick={() => setEditingTitle(false)}
              className="rounded-full border border-[#e3ddd2] bg-white px-3 py-1 text-[11px] font-medium text-[#6b6e76]"
            >
              {t("取消")}
            </button>
          </form>
        ) : (
          <h1 className="display text-2xl sm:text-[30px]">
            <button
              type="button"
              onClick={() => {
                setTitleDraft(session.title);
                setEditingTitle(true);
              }}
              title={t("点一下改标题")}
              className="rounded-xl text-left transition hover:bg-white/70"
            >
              {session.title}
            </button>
          </h1>
        )}
        {live ? (
          <label className="inline-flex items-center gap-1.5 text-xs text-[#5b5e66]">
            <Orb size={18} pal={PERSONA_PAL[session.persona]} />
            <span className="sr-only">{t("切换人格")}</span>
            <select
              value={session.persona}
              disabled={switchingPersona}
              aria-label={t("切换人格")}
              title={t("换个人格陪你聊")}
              onChange={async (event) => {
                setSwitchingPersona(true);
                try {
                  await setPersona({
                    sessionId,
                    persona: event.target.value as PersonaId,
                  });
                } catch (error) {
                  onToast(t("切换人格失败：{0}", errorMessage(error)));
                } finally {
                  setSwitchingPersona(false);
                }
              }}
              className="cursor-pointer appearance-none rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-xs text-[#4b4f57] transition hover:border-[#101114] focus:border-[#101114] focus:outline-none"
            >
              {PERSONAS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs text-[#5b5e66]">
            <Orb size={18} pal={PERSONA_PAL[session.persona]} />
            {meta.label}
          </span>
        )}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
            live
              ? "border-emerald-300 bg-emerald-50 text-emerald-700"
              : "border-[#e3ddd2] bg-white text-[#8a867c]"
          }`}
        >
          {live && (
            <span className="anim-breathe h-1.5 w-1.5 rounded-full bg-emerald-500" />
          )}
          {live ? t("直播中") : t("已结束")}
        </span>
        <Elapsed since={session.startedAt} until={session.endedAt} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {live && (
            <button
              disabled={suggesting}
              onClick={async () => {
                setSuggesting(true);
                try {
                  await suggestNow({ sessionId });
                } catch (error) {
                  onToast(t("找话题失败：{0}", errorMessage(error)));
                } finally {
                  setSuggesting(false);
                }
              }}
              className="btn-tint px-4 py-2 text-xs"
            >
              {suggesting ? (
                t("正在想话题…")
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <SparkleIcon size={12} />
                  {t("让它找个话题")}
                </span>
              )}
            </button>
          )}
          {live && (
            <button
              disabled={ending}
              onClick={async () => {
                setEnding(true);
                try {
                  await endSession({ sessionId });
                } catch (error) {
                  onToast(t("结束失败：{0}", errorMessage(error)));
                  setEnding(false);
                }
              }}
              className="btn-line px-4 py-2 text-xs"
            >
              {ending ? t("正在收尾…") : t("结束这场 · 出小结")}
            </button>
          )}
        </div>
      </div>
      {!live && (
        <p className="card-quiet px-4 py-3 text-xs text-[#5b5e66]">
          {t("这场已经结束了。下面是它看过的屏幕和留下的小结；想接着聊就回首页开一场新的。")}
        </p>
      )}
      <VoiceChatPanel
        sessionId={sessionId}
        live={live}
        persona={session.persona}
        onToast={onToast}
        autoStart={autoVoice}
        userId={session.userId}
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Feed session={session} onToast={onToast} />
          <TalkPanel sessionId={sessionId} live={live} onToast={onToast} userId={session.userId} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <ScreenPanel sessionId={sessionId} live={live} onToast={onToast} />
          {session.userId ? (
            <MemoriesPanel userId={session.userId} onCleared={onBack} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ---------- homepage demo ---------- */

type DemoBeat =
  | { who: "user"; text: string }
  | {
      who: "agent";
      kind: "remark" | "proactive" | "reply";
      text: string;
      activity?: string;
      score?: string;
      tags?: string[];
      intent?: "ask" | "note" | "hint";
    };

// A short scripted moment for the home page: an evening of gaming where the
// friend notices what's on screen, checks in about an exam it remembers, and
// looks something up after you say you're nervous.
const DEMO_BEATS: DemoBeat[] = [
  {
    who: "agent",
    kind: "remark",
    activity: t("在玩《英雄联盟》"),
    intent: "ask",
    text: t("12 杀 3 死了，这波发育挺肥啊——刚才你为啥先交闪现去追他？"),
  },
  { who: "user", text: t("怕他跑了哈哈，结果被反杀") },
  {
    who: "agent",
    kind: "remark",
    intent: "hint",
    text: t("下次留个位移再追，他敢回头你就赚了。"),
  },
  {
    who: "agent",
    kind: "proactive",
    text: t("对了，你上次说下周要考科三——练得怎么样了？"),
  },
  { who: "user", text: t("有点紧张，周三就考了") },
  {
    who: "agent",
    kind: "reply",
    tags: [t("联网")],
    text: t("紧张正常。我刚帮你查了，周三上午考场人不算多，早点去。要不要我把灯光模拟的要点念给你听？"),
  },
];

const DEMO_MEMORIES = [
  {
    kind: t("偏好"),
    text: t("喜欢玩《英雄联盟》"),
    color: "border-violet-200 bg-violet-50 text-violet-700",
  },
  {
    kind: t("事件"),
    text: t("下周三考驾照科目三"),
    color: "border-amber-200 bg-amber-50 text-amber-800",
  },
];

/** True once the element has entered the viewport (stays true afterwards). */
function useSeenOnce(ref: React.RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

/**
 * The demo transcript on the home page. Uses the same bubble/chip styles as
 * the real chat feed so it reads as part of the product, not an ad.
 */
function DemoShowcase({
  persona = "friend",
  className = "",
}: {
  persona?: PersonaId;
  className?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const seen = useSeenOnce(ref);
  const [play, setPlay] = useState(0);
  // Shown statically at first; once in view (or when “再看一遍” is pressed)
  // the lines replay one after another with a small stagger.
  const replay = seen || play > 0;
  const chip =
    "rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b6e76]";
  return (
    <section
      ref={ref}
      className={`w-full text-left ${className}`}
      aria-label={t("演示：它平时怎么陪你")}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t("Demo · 一个周五晚上的片段")}</p>
          <h2 className="display mt-2 text-xl sm:text-2xl">
            {t("它平时大概是这样陪你的")}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setPlay((n) => n + 1)}
          className="btn-line shrink-0 px-3.5 py-1.5 text-xs"
        >
          {t("再看一遍")}
        </button>
      </div>
      <div className="card mt-4 p-5 sm:p-6">
        <div
          key={`${play}-${replay ? "on" : "off"}`}
          className="flex flex-col gap-3.5"
        >
          {DEMO_BEATS.map((beat, index) => {
            const anim = replay ? "anim-rise " : "";
            const style = replay
              ? { animationDelay: `${index * 520}ms` }
              : undefined;
            if (beat.who === "user") {
              return (
                <div
                  key={index}
                  className={`${anim}flex justify-end`}
                  style={style}
                >
                  <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-[#101114] px-4 py-2.5 text-sm leading-relaxed text-white">
                    {beat.text}
                  </div>
                </div>
              );
            }
            const isProactive = beat.kind === "proactive";
            return (
              <div
                key={index}
                className={`${anim}flex gap-2.5`}
                style={style}
              >
                <div className="mt-0.5 shrink-0">
                  <Orb size={30} pal={PERSONA_PAL[persona]}>
                    <PersonaIcon id={persona} size={15} />
                  </Orb>
                </div>
                <div
                  className={`min-w-0 flex-1 rounded-3xl rounded-tl-lg border px-4 py-2.5 text-sm ${
                    isProactive
                      ? "border-violet-300/70 bg-violet-50 text-violet-950"
                      : "border-[#e7e2d8] bg-white text-[#101114]"
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    {beat.activity && (
                      <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
                        {t("它看出你在：{0}", beat.activity)}
                      </span>
                    )}
                    {isProactive && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
                        <SparkleIcon size={10} />
                        {t("主动搭话")}
                      </span>
                    )}
                    {beat.kind === "reply" && <span className={chip}>{t("接话")}</span>}
                    {beat.intent === "ask" && (
                      <span className="rounded-full border border-sky-300 bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                        {t("提问")}
                      </span>
                    )}
                    {beat.intent === "hint" && (
                      <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {t("提示")}
                      </span>
                    )}
                    {beat.score && (
                      <span className="mono rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {t("打分 {0}", beat.score)}
                      </span>
                    )}
                    {beat.tags?.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-[#f1ede5] px-2 py-0.5 text-[10px] text-[#6b6e76]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                    {beat.text}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#ece7dd] pt-4">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#8a867c]">
            <MemoryIcon size={13} />
            {t("它记得的你")}
          </span>
          {DEMO_MEMORIES.map((memory) => (
            <span
              key={memory.text}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${memory.color}`}
            >
              <span className="text-[10px] font-semibold">{memory.kind}</span>
              {memory.text}
            </span>
          ))}
          <span className="ml-auto text-[11px] text-[#9a958a]">
            {t("这些事都是聊天时自己记下的，也能让它忘掉")}
          </span>
        </div>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-[#9a958a]">
        {t("看屏搭话、好奇发问、主动聊起你的事、联网查资料、记住你——都是它自己决定的；它说的话会用语音念出来，你也可以按住直接跟它说。")}
      </p>
    </section>
  );
}

/* ---------- landing ---------- */

function Landing({
  user,
  onCreated,
  onToast,
}: {
  user: Doc<"users">;
  onCreated: (sessionId: Id<"sessions">, options?: { voice?: boolean }) => void;
  onToast: (message: string) => void;
}) {
  const ensureSession = useMutation(api.sidecar.ensureSession);
  const deleteSession = useMutation(api.sidecar.deleteSession);
  const sessions = useQuery(api.sidecar.listSessions, { userId: user._id });
  // Cross-conversation search (“search what was said”): hits from every
  // conversation of this user, newest first from the search index.
  const [search, setSearch] = useState("");
  const searchTerm = search.trim();
  const crossResults = useQuery(
    api.sidecar.searchAllRemarks,
    searchTerm.length >= 2 ? { userId: user._id, term: searchTerm } : "skip",
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<Id<"sessions"> | null>(null);
  const [deletingId, setDeletingId] = useState<Id<"sessions"> | null>(null);
  const removeSession = async (sessionId: Id<"sessions">) => {
    setDeletingId(sessionId);
    try {
      await deleteSession({ sessionId });
      setConfirmDeleteId(null);
      onToast(t("这场对话已删除：消息、截图和记录都清掉了"));
    } catch (error) {
      onToast(t("删除失败：{0}", errorMessage(error)));
    } finally {
      setDeletingId(null);
    }
  };
  // While you're on the home page the friend may still speak (proactive
  // check-ins land in the live conversation): surface its newest line here.
  const liveSession = (sessions ?? []).find(
    (session) => session.status === "live",
  );
  const latest = useQuery(
    api.sidecar.latestRemark,
    liveSession ? { sessionId: liveSession._id } : "skip",
  );
  const lastNoticedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!latest) return;
    if (lastNoticedRef.current === null) {
      lastNoticedRef.current = latest.createdAt;
      return;
    }
    if (latest.createdAt > lastNoticedRef.current) {
      lastNoticedRef.current = latest.createdAt;
      notifyBackground(latest.text);
    }
  }, [latest]);
  const [persona, setPersona] = useState<PersonaId>("friend");
  const [title, setTitle] = useState("");
  const [starting, setStarting] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidecar_onboarded") !== "1";
    } catch {
      return false;
    }
  });
  const dismissOnboarding = () => {
    try {
      localStorage.setItem("sidecar_onboarded", "1");
    } catch {
      // ignore storage failures
    }
    setShowOnboarding(false);
  };

  const start = async (voice = false) => {
    if (starting) return;
    setStarting(true);
    try {
      const sessionId = await ensureSession({
        userId: user._id,
        persona,
        title: title.trim() || undefined,
      });
      onCreated(sessionId, { voice });
    } catch (error) {
      onToast(t("进入聊天失败：{0}", errorMessage(error)));
    } finally {
      setStarting(false);
    }
  };

  const hour = new Date().getHours();
  const greeting =
    hour < 6 ? t("凌晨好") : hour < 12 ? t("上午好") : hour < 14 ? t("中午好") : hour < 18 ? t("下午好") : t("晚上好");
  const selected = PERSONA_BY_ID[persona];
  const narrow = useIsNarrow();
  const orbSize = (id: PersonaId) => {
    const order = PERSONAS.findIndex((item) => item.id === id);
    const diff = Math.abs(order - PERSONAS.findIndex((item) => item.id === persona));
    if (narrow) return diff === 0 ? 96 : diff === 1 ? 58 : 42;
    return diff === 0 ? 168 : diff === 1 ? 108 : 80;
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-28 pt-10 sm:px-6 sm:pt-16">
      <section className="anim-rise text-center">
        <p className="eyebrow">Sidecar Studio</p>
        <h1 className="display mt-3 text-[2.5rem] sm:text-6xl">
          {greeting}，{user.nickname}。
        </h1>
        <p className="lede mx-auto mt-4 max-w-xl text-[15px] sm:text-base">
          {t("挑一个今天想陪你的人格。可以对着它说话，也可以打字；让它看一眼你的屏幕，它会记住你聊过的事，隔一会儿还会主动回来搭话。")}
        </p>
      </section>

      {latest && liveSession && (
        <section
          className="anim-rise card mx-auto mt-8 flex max-w-2xl flex-wrap items-center gap-3 px-4 py-3 text-left sm:px-5"
          aria-label={t("它刚说的话")}
          style={{ animationDelay: "40ms" }}
        >
          <Orb size={30} pal={PERSONA_PAL[liveSession.persona]}>
            <PersonaIcon id={liveSession.persona} size={15} />
          </Orb>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] text-[#8a867c]">
              {latest.kind === "proactive" ? t("它刚主动来找你：") : t("它刚才说：")}
            </span>
            <span className="mt-0.5 block break-words text-sm leading-relaxed text-[#101114]">
              {latest.text}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onCreated(liveSession._id)}
            className="btn-dark shrink-0 px-4 py-2 text-xs"
          >
            {t("回它一句 →")}
          </button>
        </section>
      )}

      {showOnboarding && (
        <section
          className="anim-rise card mx-auto mt-8 max-w-2xl p-4 text-left sm:p-5"
          aria-label={t("新手引导")}
          style={{ animationDelay: "60ms" }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-[#101114]">{t("三步开始")}</p>
              <ol className="mt-2 flex flex-col gap-1.5 text-[13px] leading-relaxed text-[#4b4f57]">
                <li>{t("① 挑一个下面的人格，点「开始聊天 →」")}</li>
                <li>{t("② 在聊天页点「开始语音对话」，或者按住说话、直接打字")}</li>
                <li>{t("③ 点「选择屏幕」让它看一眼你在干什么（截图 24 小时后自动删除）")}</li>
              </ol>
            </div>
            <button
              type="button"
              onClick={dismissOnboarding}
              className="btn-line shrink-0 px-3 py-1.5 text-xs"
            >
              {t("知道了")}
            </button>
          </div>
        </section>
      )}

      <section
        className="anim-rise mt-12 flex flex-col items-center"
        aria-label={t("选择人格")}
        style={{ animationDelay: "80ms" }}
      >
        <div className={`orb-grid ${narrow ? "gap-2.5" : "gap-5 sm:gap-8"}`}>
          {PERSONAS.map((item) => {
            const isSelected = item.id === persona;
            const size = orbSize(item.id);
            return (
              <button
                key={item.id}
                onClick={() => setPersona(item.id)}
                aria-pressed={isSelected}
                aria-label={`${item.label}：${item.desc}`}
                className="group flex flex-col items-center gap-3 rounded-3xl focus-visible:outline-offset-8"
              >
                <span className="relative inline-grid place-items-center">
                  {isSelected && (
                    <span className="orb-ring anim-ring absolute inset-0" aria-hidden="true" />
                  )}
                  <Orb
                    size={size}
                    pal={PERSONA_PAL[item.id]}
                    className={`transition-all duration-300 ${
                      isSelected ? "anim-orb" : "opacity-80 group-hover:opacity-100"
                    }`}
                  >
                    {isSelected ? (
                      <span className="grid h-[36%] w-[36%] place-items-center rounded-full bg-white shadow-[0_8px_20px_-6px_rgba(16,17,20,.35)]">
                        <PersonaIcon id={item.id} size={Math.round(size * 0.2)} />
                      </span>
                    ) : null}
                  </Orb>
                </span>
                <span
                  className={`text-xs font-medium transition sm:text-sm ${
                    isSelected ? "text-[#101114]" : "text-[#8a867c]"
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-6 text-center">
          <p className="text-lg font-bold tracking-tight text-[#101114]">
            {selected.label}
          </p>
          <p className="mt-0.5 text-sm text-[#5b5e66]">{selected.desc}</p>
        </div>
      </section>

      <section
        className="anim-rise mx-auto mt-10 flex w-full max-w-2xl flex-col gap-3 sm:flex-row"
        style={{ animationDelay: "160ms" }}
      >
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t("给这场对话起个名字（可选，比如“周末夜聊”）")}
          aria-label={t("对话名字")}
          className="field flex-1"
        />
        <button
          onClick={() => void start(true)}
          disabled={starting}
          className="btn-dark inline-flex items-center justify-center gap-2 px-6 py-3 text-sm"
        >
          <MicIcon size={16} color="#ffffff" />
          {starting ? t("正在进入…") : t("语音开聊")}
        </button>
        <button
          onClick={() => void start(false)}
          disabled={starting}
          className="btn-line px-6 py-3 text-sm"
        >
          {t("打字聊天 →")}
        </button>
      </section>
      <ul
        className="anim-rise mt-5 flex flex-wrap justify-center gap-2 text-[11px] text-[#6b6e76]"
        style={{ animationDelay: "220ms" }}
      >
        {FEATURES.map((feature) => (
          <li
            key={feature}
            className="rounded-full border border-[#e3ddd2] bg-white/70 px-3 py-1"
          >
            {feature}
          </li>
        ))}
      </ul>

      <div className="anim-rise mt-16" style={{ animationDelay: "250ms" }}>
        <DemoShowcase />
      </div>

      <section className="anim-rise mt-16" style={{ animationDelay: "280ms" }}>
        <div className="flex items-end justify-between">
          <h2 className="display text-xl sm:text-2xl">{t("最近的对话")}</h2>
          <span className="text-xs text-[#9a958a]">
            {t("{0} 场", (sessions ?? []).length)}
          </span>
        </div>
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("搜索所有对话里说过的话…")}
          aria-label={t("搜索所有对话里说过的话…")}
          className="field mt-4"
        />
        {searchTerm.length >= 2 ? (
          <div className="mt-4 flex flex-col gap-2.5" aria-label="search results">
            {(crossResults ?? []).length === 0 && (
              <div className="card-quiet px-5 py-6 text-sm text-[#7c8088]">
                {crossResults === undefined
                  ? t("在找了…")
                  : t("没找到说过这句话。")}
              </div>
            )}
            {(crossResults ?? []).map((hit) => (
              <button
                key={hit._id}
                type="button"
                onClick={() => onCreated(hit.sessionId)}
                className="card lift flex w-full items-center gap-3 px-4 py-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm text-[#101114]">
                    {hit.role === "user" ? t("你：{0}", hit.text) : hit.text}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#8a867c]">
                    {hit.sessionTitle} ·{" "}
                    {new Date(hit.createdAt).toLocaleString(langTag())}
                  </span>
                </span>
                <span className="shrink-0 text-[#b3ac9e]" aria-hidden="true">
                  →
                </span>
              </button>
            ))}
          </div>
        ) : (
        <div className="mt-4 flex flex-col gap-2.5">
          {(sessions ?? []).length === 0 && (
            <div className="card-quiet px-5 py-6 text-sm text-[#7c8088]">
              {t("还没有对话，挑好人格点「开始聊天」就行。")}
            </div>
          )}
          {(sessions ?? []).map((session) => {
            const meta = PERSONA_BY_ID[session.persona];
            const confirming = confirmDeleteId === session._id;
            return (
              <div
                key={session._id}
                className="card lift flex items-center gap-3.5 px-4 py-3"
              >
                <button
                  type="button"
                  onClick={() => onCreated(session._id)}
                  className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                >
                  <Orb size={26} pal={PERSONA_PAL[session.persona]} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[#101114]">
                      {session.title}
                    </span>
                    <span className="block text-[11px] text-[#8a867c]">
                      {new Date(session.startedAt).toLocaleString(langTag())} · {meta.label}
                    </span>
                  </span>
                </button>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] ${
                    session.status === "live"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-[#f1ede5] text-[#8a867c]"
                  }`}
                >
                  {session.status === "live" ? t("进行中") : t("已结束")}
                </span>
                {confirming ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deletingId === session._id}
                      onClick={() => void removeSession(session._id)}
                      className="rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-700 disabled:opacity-50"
                    >
                      {deletingId === session._id ? "…" : t("确认删")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76]"
                    >
                      {t("取消")}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(session._id)}
                    title={t("删掉这场对话（消息、截图、记录都会清掉）")}
                    aria-label={t("删掉这场对话")}
                    className="shrink-0 rounded-full px-1.5 text-[11px] text-[#b3ac9e] transition hover:text-rose-600"
                  >
                    {t("删")}
                  </button>
                )}
                <span className="text-[#b3ac9e]" aria-hidden="true">
                  →
                </span>
              </div>
            );
          })}
        </div>
        )}
      </section>
    </div>
  );
}

/* ---------- app shell ---------- */

/* ---------- personal center: account + usage ---------- */

const USAGE_KIND_LABELS: Record<string, string> = {
  chat: t("聊天回复"),
  look: t("看屏幕"),
  proactive: t("主动搭话"),
  greet: t("开场白"),
  summary: t("收尾小结"),
  tts: t("语音朗读"),
  stt: t("语音识别"),
  search: t("联网搜索"),
};

function formatUsd(value: number): string {
  if (!value) return "$0";
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

function formatCount(value: number): string {
  return Math.round(value).toLocaleString(langTag());
}

function ProfileView({
  user,
  onBack,
  onToast,
  onSignOut,
}: {
  user: Doc<"users">;
  onBack: () => void;
  onToast: (message: string) => void;
  onSignOut?: () => void;
}) {
  void onToast;
  const usage = useQuery(api.usage.summary, { userId: user._id });
  const errors = useQuery(api.errors.recent, { userId: user._id });
  const tzLabel = (() => {
    if (typeof user.tzOffsetMinutes !== "number") return t("时区未记录");
    const hours = -user.tzOffsetMinutes / 60;
    const sign = hours >= 0 ? "+" : "";
    return `UTC${sign}${Number.isInteger(hours) ? hours : hours.toFixed(1)}`;
  })();
  const lookPercent = usage
    ? Math.min(
        100,
        Math.max(
          Math.round((usage.looksLastHour / Math.max(1, usage.lookBudget)) * 100),
          Math.round(
            (usage.lookSpend.estCostUsd / Math.max(0.01, usage.lookBudgetUsd)) * 100,
          ),
        ),
      )
    : 0;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-8 sm:px-6 sm:pt-12">
      <button type="button" onClick={onBack} className="btn-line px-3.5 py-1.5 text-xs">
        {t("← 返回")}
      </button>
      <header className="anim-rise mt-6 text-center">
        <p className="eyebrow">{t("个人中心")}</p>
        <h1 className="display mt-3 text-[2rem] sm:text-4xl">{user.nickname}</h1>
        <p className="lede mx-auto mt-3 max-w-xl text-sm">
          {user.workosId
            ? t("已通过 WorkOS 登录，数据跟着账号走。")
            : t("设备模式：这台设备上的昵称登录。")}
          {" "}{t("加入于 {0} · {1}", new Date(user.createdAt).toLocaleDateString(langTag()), tzLabel)}
        </p>
      </header>

      {usage === undefined ? (
        <p className="mt-10 text-center text-sm text-[#8a867c]">{t("在读了…")}</p>
      ) : usage === null ? (
        <p className="mt-10 text-center text-sm text-[#8a867c]">{t("暂时读不到用量。")}</p>
      ) : (
        <>
          <section className="mt-8 grid gap-3 sm:grid-cols-3" aria-label={t("用量窗口")}>
            {(
              [
                { label: t("最近 1 小时"), totals: usage.hour },
                { label: t("今天"), totals: usage.today },
                { label: t("近 7 天"), totals: usage.week },
              ] as const
            ).map(({ label, totals }) => (
              <div key={label} className="card p-4 sm:p-5">
                <p className="text-[11px] tracking-wide text-[#9a958a]">{label}</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#101114]">
                  {formatUsd(totals.estTotalUsd)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#7c8088]">
                  {t("估算费用（模型 + 朗读）")}
                </p>
                <p className="mt-1 text-[10px] text-[#9a958a]">
                  {t(
                    "模型 {0} · 朗读 {1}",
                    formatUsd(totals.estCostUsd),
                    formatUsd(totals.estTtsCostUsd),
                  )}
                </p>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#5b5e66]">
                  <dt>{t("模型调用")}</dt>
                  <dd className="text-right font-medium text-[#101114]">
                    {t("{0} 次", formatCount(totals.llmCalls))}
                  </dd>
                  <dt>{t("输入 tokens")}</dt>
                  <dd className="text-right font-medium text-[#101114]">
                    {formatCount(totals.inputTokens)}
                  </dd>
                  <dt>{t("输出 tokens")}</dt>
                  <dd className="text-right font-medium text-[#101114]">
                    {formatCount(totals.outputTokens)}
                  </dd>
                </dl>
              </div>
            ))}
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("看屏额度")}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-bold text-[#101114]">{t("看屏额度")}</p>
              <p className="text-[11px] text-[#7c8088]">
                {t(
                  "最近 1 小时 {0} / {1} 次 · 估算 {2}",
                  usage.looksLastHour,
                  usage.lookBudget,
                  formatUsd(usage.lookSpend.estCostUsd),
                )}
              </p>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#efeae1]">
              <div
                className="h-full rounded-full bg-[#101114]"
                style={{ width: `${lookPercent}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-[#9a958a]">
              {t(
                "一小时里看屏幕的次数到上限（{0} 次）或估算费用到上限（{1}）后，自动抓拍会歇 5 分钟再继续。",
                usage.lookBudget,
                formatUsd(usage.lookBudgetUsd),
              )}
            </p>
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("按类型统计")}>
            <p className="text-sm font-bold text-[#101114]">{t("近 7 天 · 按类型")}</p>
            {usage.byKind.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">
                {t("还没有用量记录：聊一句、让它看一眼屏幕，这里就会有数。")}
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-[12px]">
                  <thead className="text-[11px] text-[#9a958a]">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">{t("类型")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("次数")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("输入 tokens")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("输出 tokens")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("字数")}</th>
                      <th className="py-1.5 text-right font-medium">{t("≈ 费用")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.byKind.map((row) => (
                      <tr key={row.kind} className="border-t border-[#f1ede5]">
                        <td className="py-1.5 pr-2 font-medium text-[#101114]">
                          {USAGE_KIND_LABELS[row.kind] ?? row.kind}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {formatCount(row.events)}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {row.inputTokens ? formatCount(row.inputTokens) : "—"}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {row.outputTokens ? formatCount(row.outputTokens) : "—"}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {row.ttsChars ? formatCount(row.ttsChars) : "—"}
                        </td>
                        <td className="py-1.5 text-right font-medium text-[#101114]">
                          {row.estCostUsd ? formatUsd(row.estCostUsd) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("最近的调用")}>
            <p className="text-sm font-bold text-[#101114]">{t("最近发生的")}</p>
            {usage.recent.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">{t("还没有记录。")}</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5 text-[12px] text-[#4b4f57]">
                {usage.recent.map((event, index) => (
                  <li
                    key={`${event.at}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-[#f1ede5] pb-1.5 last:border-b-0 last:pb-0"
                  >
                    <span className="font-medium text-[#101114]">
                      {USAGE_KIND_LABELS[event.kind] ?? event.kind}
                    </span>
                    <span className="font-mono text-[11px] text-[#8a867c]">
                      {event.inputTokens ? t("入 {0} · ", formatCount(event.inputTokens)) : ""}
                      {event.outputTokens ? t("出 {0} · ", formatCount(event.outputTokens)) : ""}
                      {event.chars ? t("{0} 字 · ", formatCount(event.chars)) : ""}
                      {new Date(event.at).toLocaleString(langTag(), {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("最近出错")}>
            <p className="text-sm font-bold text-[#101114]">{t("最近出错")}</p>
            {errors === undefined ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">{t("在读了…")}</p>
            ) : errors.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">
                {t("这 7 天没有出错记录。")}
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5 text-[12px] text-[#4b4f57]">
                {errors.map((err) => (
                  <li
                    key={err._id}
                    className="border-b border-[#f1ede5] pb-1.5 last:border-b-0 last:pb-0"
                  >
                    <span className="block break-words text-[#101114]">{err.message}</span>
                    <span className="mt-0.5 block font-mono text-[11px] text-[#8a867c]">
                      {err.source === "client" ? t("浏览器") : t("服务器")} · {err.where} ·{" "}
                      {new Date(err.at).toLocaleString(langTag(), {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="mt-5 text-[11px] leading-relaxed text-[#9a958a]">
            {t("模型费用是估算：按 {0} 的输入 ${1}/M、缓存输入 ${2}/M、输出 ${3}/M 计算，实际以服务商账单为准。", usage.pricing.model, usage.pricing.inputPerMillion, usage.pricing.cachedInputPerMillion, usage.pricing.outputPerMillion)}
            {" "}
            {t("语音朗读按真正合成（非缓存）的字数估算（每千字 ${0}），语音识别按每次流式会话或一键转写计次，联网搜索按调用次数计。", usage.pricing.ttsPerThousandChars)}
            {" "}
            {t("明细最多保留 90 天；删掉对话不会删掉用量记录（它们不含聊天内容）。")}
          </p>
        </>
      )}

      {onSignOut ? (
        <div className="mt-8 text-center">
          <button type="button" onClick={onSignOut} className="btn-line px-4 py-2 text-xs">
            {t("退出登录")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- auth + app shell ---------- */

// WorkOS AuthKit is enabled when a client id is baked in at build time
// (src/main.tsx then wraps the app in AuthKitProvider). Without it the app
// falls back to the device-based nickname sign-in.
const WORKOS_ENABLED = Boolean(import.meta.env.VITE_WORKOS_CLIENT_ID);

/** A human name from the AuthKit profile: full name, else the email's local part. */
function workosDisplayName(
  profile:
    | { firstName?: string | null; lastName?: string | null; email?: string | null }
    | null
    | undefined,
): string {
  const full = [profile?.firstName, profile?.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  if (full) return full.slice(0, 24);
  const local = profile?.email?.split("@")[0]?.trim();
  return local ? local.slice(0, 24) : "";
}

type Gate = React.ReactNode;

/** Hero + orbs + feature chips shown while signed out. */
function GateHero({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-3xl flex-col items-center justify-center px-4 py-14 text-center">
      <p className="eyebrow anim-fade">Voice companion · Build Break</p>
      <h1
        className="display anim-rise mt-4 text-[2.75rem] sm:text-6xl"
        style={{ animationDelay: "60ms" }}
      >
        {t("你的屏幕旁，")}
        <br />
        {t("有个声音在陪你。")}
      </h1>
      <p
        className="lede anim-rise mx-auto mt-5 max-w-lg text-[15px] sm:text-lg"
        style={{ animationDelay: "120ms" }}
      >
        {t("一个用语音陪你聊天的搭子：看得见你的屏幕，记得你说过的事，隔一会儿还会主动回来找你搭话。")}
      </p>
      <div
        className="anim-rise mt-12 w-full"
        style={{ animationDelay: "200ms" }}
      >
        <OrbHero centerPal="pal-friend" active />
      </div>
      {children}
      <ul
        className="anim-rise mt-8 flex flex-wrap justify-center gap-2 text-[11px] text-[#6b6e76]"
        style={{ animationDelay: "340ms" }}
      >
        {FEATURES.map((feature) => (
          <li
            key={feature}
            className="rounded-full border border-[#e3ddd2] bg-white/70 px-3 py-1"
          >
            {feature}
          </li>
        ))}
      </ul>
      <div
        className="anim-rise mt-12 w-full max-w-2xl"
        style={{ animationDelay: "420ms" }}
      >
        <DemoShowcase />
      </div>
      <p className="mt-6 text-[11px] text-[#9a958a]">
        {t("你的搭子会记住你聊过的事；「它记得的你」面板里可以随时删掉任何一条。")}
      </p>
    </div>
  );
}

const CADENCE_OPTIONS = [
  { label: t("偶尔"), minutes: 90 },
  { label: t("常聊"), minutes: 45 },
  { label: t("话痨"), minutes: 20 },
] as const;

/**
 * Header pill that opens the proactive settings: on/off, how often the friend
 * comes back when you're quiet, and the night-time quiet window.
 */
function ProactiveMenu({
  user,
  onToast,
}: {
  user: Doc<"users">;
  onToast: (message: string) => void;
}) {
  const setProactive = useMutation(api.users.setProactive);
  const setQuietHours = useMutation(api.users.setQuietHours);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const enabled = user.proactiveEnabled !== false;
  const cadence = user.proactiveCadenceMinutes ?? 45;
  const quietOn = user.quietHoursEnabled !== false;
  const quietStart = user.quietStartHour ?? 23;
  const quietEnd = user.quietEndHour ?? 8;
  const pad = (hour: number) => String(hour).padStart(2, "0");

  const run = async (fn: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      onToast(message);
    } catch (error) {
      onToast(t("设置失败：{0}", errorMessage(error)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative hidden sm:block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={t("主动搭话设置")}
        className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
          enabled
            ? "border-violet-300 bg-violet-50 text-violet-700"
            : "border-[#e3ddd2] bg-white text-[#8a867c]"
        }`}
      >
        {enabled ? t("主动搭话 · 开") : t("主动搭话 · 关")}
      </button>
      {open && (
        <div className="anim-fade absolute right-0 top-[calc(100%+8px)] z-30 w-[min(20rem,calc(100vw-2.5rem))] rounded-2xl border border-[#e3ddd2] bg-white p-3.5 text-left shadow-[0_24px_50px_-20px_rgba(16,17,20,.35)]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-[#101114]">{t("主动搭话")}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  () => setProactive({ userId: user._id, enabled: !enabled }),
                  !enabled
                    ? t("已打开主动搭话：你不说话时它也会来找你")
                    : t("已关闭主动搭话：它不会再主动开口"),
                )
              }
              aria-pressed={enabled}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                enabled
                  ? "bg-[#101114] text-white"
                  : "border border-[#e3ddd2] bg-white text-[#6b6e76]"
              }`}
            >
              {enabled ? t("开着") : t("关着")}
            </button>
          </div>
          <p className="mt-3 text-[11px] font-semibold text-[#101114]">
            {t("多久来找你一次")}
            <span className="ml-1 font-normal text-[#9a958a]">{t("你不说话的时候")}</span>
          </p>
          <div className="mt-1.5 flex gap-1.5">
            {CADENCE_OPTIONS.map((option) => (
              <button
                key={option.minutes}
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    () =>
                      setProactive({
                        userId: user._id,
                        enabled,
                        cadenceMinutes: option.minutes,
                      }),
                    t("主动搭话频率已设为「{0}」", option.label),
                  )
                }
                aria-pressed={cadence === option.minutes}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  cadence === option.minutes
                    ? "bg-[#101114] text-white"
                    : "border border-[#e3ddd2] bg-white text-[#6b6e76] hover:text-[#101114]"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold text-[#101114]">{t("安静时段")}</p>
              <p className="mt-0.5 text-[10px] text-[#9a958a]">
                {t("这段时间不主动开口（本地时间）")}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    setQuietHours({
                      userId: user._id,
                      enabled: !quietOn,
                      startHour: quietStart,
                      endHour: quietEnd,
                      tzOffsetMinutes: new Date().getTimezoneOffset(),
                    }),
                  !quietOn
                    ? t("已打开安静时段：{0}:00–{1}:00 不主动开口", pad(quietStart), pad(quietEnd))
                    : t("已关闭安静时段：它什么时候都可能开口"),
                )
              }
              aria-pressed={quietOn}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                quietOn
                  ? "border-[#101114] bg-[#101114] text-white"
                  : "border-[#e3ddd2] bg-white text-[#8a867c]"
              }`}
            >
              {quietOn ? t("已开启") : t("已关闭")}
            </button>
          </div>
          {quietOn && (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#4b4f57]">
              <span>{t("从")}</span>
              <select
                value={quietStart}
                disabled={busy}
                aria-label={t("安静时段开始小时")}
                onChange={(event) =>
                  void run(
                    () =>
                      setQuietHours({
                        userId: user._id,
                        enabled: true,
                        startHour: Number(event.target.value),
                        endHour: quietEnd,
                        tzOffsetMinutes: new Date().getTimezoneOffset(),
                      }),
                    t("安静时段改为 {0}:00–{1}:00", pad(Number(event.target.value)), pad(quietEnd)),
                  )
                }
                className="rounded-lg border border-[#ddd6ca] bg-white px-1.5 py-0.5 text-[11px] text-[#101114] focus:border-[#101114] focus:outline-none"
              >
                {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => (
                  <option key={hour} value={hour}>
                    {pad(hour)}:00
                  </option>
                ))}
              </select>
              <span>{t("到")}</span>
              <select
                value={quietEnd}
                disabled={busy}
                aria-label={t("安静时段结束小时")}
                onChange={(event) =>
                  void run(
                    () =>
                      setQuietHours({
                        userId: user._id,
                        enabled: true,
                        startHour: quietStart,
                        endHour: Number(event.target.value),
                        tzOffsetMinutes: new Date().getTimezoneOffset(),
                      }),
                    t("安静时段改为 {0}:00–{1}:00", pad(quietStart), pad(Number(event.target.value))),
                  )
                }
                className="rounded-lg border border-[#ddd6ca] bg-white px-1.5 py-0.5 text-[11px] text-[#101114] focus:border-[#101114] focus:outline-none"
              >
                {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => (
                  <option key={hour} value={hour}>
                    {pad(hour)}:00
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Page chrome shared by both sign-in modes. */
/** 中文 / English switch: stores the choice, tells the server (so replies
    follow the language too) and reloads so every t() call is re-evaluated. */
function LanguageToggle({ userId }: { userId?: Id<"users"> }) {
  const setLangMutation = useMutation(api.users.setLang);
  const [busy, setBusy] = useState(false);
  const lang = getLang();
  const next: Lang = lang === "en" ? "zh" : "en";
  const switchTo = async () => {
    if (busy) return;
    setBusy(true);
    if (userId) {
      try {
        await setLangMutation({ userId, lang: next });
      } catch {
        // the UI switch still applies if the server didn't hear about it
      }
    }
    setLang(next);
  };
  return (
    <button
      type="button"
      onClick={() => void switchTo()}
      disabled={busy}
      title={t("界面语言")}
      aria-label={t("界面语言")}
      className="shrink-0 rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76] transition hover:border-[#101114] hover:text-[#101114] disabled:opacity-50"
    >
      {next === "en" ? "EN" : "中文"}
    </button>
  );
}

function AppShell({
  user,
  gate,
  onSignOut,
  loading,
}: {
  user: Doc<"users"> | null | undefined;
  gate: Gate;
  onSignOut?: () => void;
  loading?: React.ReactNode;
}) {
  const [selectedId, setSelectedId] = useState<Id<"sessions"> | null>(null);
  // Personal center (account + usage) replaces the landing / session view.
  const [profileOpen, setProfileOpen] = useState(false);
  // Set when the user entered via “语音开聊”: the voice panel starts itself.
  const [autoVoice, setAutoVoice] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const userId = user?._id ?? null;
  const openSession = (
    sessionId: Id<"sessions">,
    options?: { voice?: boolean },
  ) => {
    setAutoVoice(Boolean(options?.voice));
    setSelectedId(sessionId);
  };
  const setNickname = useMutation(api.users.setNickname);
  const reportClientError = useMutation(api.errors.reportClient);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);

  const saveName = async () => {
    if (!user || savingName) return;
    const next = nameDraft.trim().slice(0, 24);
    if (!next) return;
    setSavingName(true);
    try {
      await setNickname({ userId: user._id, nickname: next });
      setEditingName(false);
      setToast(t("好，以后叫你「{0}」", next));
    } catch (error) {
      setToast(t("改称呼失败：{0}", errorMessage(error)));
    } finally {
      setSavingName(false);
    }
  };

  // Switching accounts (or signing out) must not leave the previous user's
  // conversation on screen.
  useEffect(() => {
    setSelectedId(null);
    setAutoVoice(false);
    setEditingName(false);
    setProfileOpen(false);
  }, [userId]);

  // Desktop shell: keep the tray / notifications in the interface language.
  useEffect(() => {
    getDesktopBridge()?.setLang?.(getLang());
  }, []);

  // Error log: uncaught page errors and unhandled rejections are reported once
  // a minute per message (they show up in the personal center's 最近出错).
  useEffect(() => {
    const seen = new Map<string, number>();
    const send = (message: string, where: string) => {
      const text = (message || "Unknown error").trim().slice(0, 300);
      if (!text || text === "Script error.") return;
      const now = Date.now();
      if (now - (seen.get(text) ?? 0) < 60_000) return;
      seen.set(text, now);
      void reportClientError({
        message: text,
        where: where.slice(0, 120),
        ...(user?._id ? { userId: user._id } : {}),
      }).catch(() => undefined);
    };
    const onError = (event: ErrorEvent) => {
      const fromError =
        event.error instanceof Error ? event.error.message : "";
      send(event.message || fromError, `window.error ${event.filename || ""}`.trim());
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      send(
        reason instanceof Error ? reason.message : String(reason),
        "unhandledrejection",
      );
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [reportClientError, user?._id]);

  // Coming back to the tab clears the unread marker in the title.
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) clearUnread();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <div className="page">
      <div className="grain" aria-hidden="true" />
      <header className="relative z-10">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-2.5 px-4 sm:px-6">
          <BrandMark size={20} />
          <span className="text-[17px] font-extrabold tracking-tight text-[#101114]">
            Sidecar
          </span>
          <span className="ml-1 hidden text-[13px] text-[#8a867c] sm:inline">
            {t("旁白")}
          </span>
          {!user ? (
            <div className="ml-auto flex items-center gap-2.5">
              <LanguageToggle />
            </div>
          ) : null}
          {user ? (
            <div className="ml-auto flex items-center gap-2.5">
              <LanguageToggle userId={user._id} />
              <ProactiveMenu user={user} onToast={setToast} />
              {editingName ? (
                <form
                  className="flex items-center gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveName();
                  }}
                >
                  <input
                    autoFocus
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value)}
                    maxLength={24}
                    aria-label={t("怎么称呼你")}
                    placeholder={t("怎么称呼你？")}
                    className="w-28 rounded-full border border-[#ddd6ca] bg-white px-2.5 py-1 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingName || !nameDraft.trim()}
                    className="rounded-full bg-[#101114] px-2.5 py-1 text-[11px] font-medium text-white transition disabled:opacity-40"
                  >
                    {savingName ? t("保存中…") : t("保存")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingName(false)}
                    className="rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76]"
                  >
                    {t("取消")}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(user.nickname);
                    setEditingName(true);
                  }}
                  title={t("点一下改称呼")}
                  className="hidden shrink-0 rounded-full px-2 py-0.5 text-sm text-[#4b4f57] transition hover:bg-white sm:inline-flex"
                >
                  {user.nickname}
                </button>
              )}
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                title={t("个人中心 · 用量")}
                className="hidden shrink-0 rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76] transition hover:border-[#101114] hover:text-[#101114] sm:inline-block"
              >
                {t("个人中心")}
              </button>
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                title={t("个人中心")}
                aria-label={t("个人中心")}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#101114] text-xs font-bold text-white transition hover:opacity-85"
              >
                {user.nickname.slice(0, 1)}
              </button>
              {onSignOut ? (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76] transition hover:border-[#101114] hover:text-[#101114]"
                >
                  {t("退出")}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>
      <main className="relative z-10">
        {user === undefined ? (
          (loading ?? (
            <p className="p-10 text-center text-sm text-[#8a867c]">{t("加载中…")}</p>
          ))
        ) : user === null ? (
          gate
        ) : profileOpen ? (
          <ProfileView
            user={user}
            onBack={() => setProfileOpen(false)}
            onToast={setToast}
            onSignOut={onSignOut}
          />
        ) : selectedId ? (
          <SessionView
            sessionId={selectedId}
            autoVoice={autoVoice}
            onBack={() => {
              setSelectedId(null);
              setAutoVoice(false);
            }}
            onToast={setToast}
          />
        ) : (
          <Landing user={user} onCreated={openSession} onToast={setToast} />
        )}
      </main>
      {toast && (
        <div className="anim-rise fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#101114] px-5 py-2.5 text-sm text-white shadow-[0_18px_40px_-16px_rgba(16,17,20,.6)]">
          {toast}
        </div>
      )}
    </div>
  );
}

/** Device-based nickname sign-in (no accounts): the original mode. */
function DeviceRoot() {
  const [deviceId] = useState<string>(() => {
    try {
      let id = localStorage.getItem("sidecar_device_id");
      if (!id) {
        id =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem("sidecar_device_id", id);
      }
      return id;
    } catch {
      return `dev-${Date.now()}`;
    }
  });
  const user = useQuery(api.users.getByDevice, { deviceId });
  const login = useMutation(api.users.login);
  const [nickname, setNickname] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const gate = (
    <GateHero>
      <form
        className="anim-rise mt-12 flex w-full max-w-xl flex-col gap-2.5 sm:flex-row"
        style={{ animationDelay: "280ms" }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (loggingIn) return;
          setLoggingIn(true);
          setError(null);
          try {
            await login({
              deviceId,
              nickname: nickname.trim() || t("朋友"),
              tzOffsetMinutes: new Date().getTimezoneOffset(),
            });
          } catch (err) {
            setError(t("进入失败：{0}", errorMessage(err)));
          } finally {
            setLoggingIn(false);
          }
        }}
      >
        <label htmlFor="nickname" className="sr-only">
          {t("我该怎么称呼你？")}
        </label>
        <input
          id="nickname"
          value={nickname}
          onChange={(event) => setNickname(event.target.value)}
          placeholder={t("我该怎么称呼你？")}
          autoComplete="nickname"
          className="field flex-1"
        />
        <button
          type="submit"
          disabled={loggingIn}
          className="btn-dark px-7 py-3 text-sm"
        >
          {loggingIn ? t("正在进入…") : t("进入我的搭子 →")}
        </button>
      </form>
      {error ? (
        <p className="mt-3 text-xs text-rose-600">{error}</p>
      ) : null}
    </GateHero>
  );

  return <AppShell user={user} gate={gate} />;
}

/** WorkOS AuthKit sign-in: real accounts (email code / OAuth via WorkOS). */
function WorkosRoot() {
  const { signIn, signOut, isLoading: authLoading, user: profile } = useAuth();
  const { isLoading: convexLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const loginWithWorkos = useMutation(api.users.loginWithWorkos);
  const [claimAttempt, setClaimAttempt] = useState(0);
  const [claimError, setClaimError] = useState<string | null>(null);
  const suggestedName = workosDisplayName(profile);

  // First sign-in: create the Convex user row for this WorkOS identity.
  const claiming = isAuthenticated && me === null;
  useEffect(() => {
    if (!claiming) {
      setClaimError(null);
      return;
    }
    let cancelled = false;
    let retries = 0;
    let timer: number | undefined;
    const run = async () => {
      try {
        await loginWithWorkos({
          ...(suggestedName ? { nickname: suggestedName } : {}),
          tzOffsetMinutes: new Date().getTimezoneOffset(),
        });
      } catch (error) {
        if (cancelled) return;
        retries += 1;
        if (retries >= 4) setClaimError(errorMessage(error));
        else timer = window.setTimeout(() => void run(), 1200 * retries);
      }
    };
    void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [claiming, loginWithWorkos, claimAttempt, suggestedName]);

  // An account created before a name was known shows the placeholder “朋友”:
  // upgrade it from the AuthKit profile as soon as the name is available.
  const nameSyncingRef = useRef(false);
  const needsName = Boolean(
    isAuthenticated && me && me.nickname === "朋友" && suggestedName,
  );
  useEffect(() => {
    if (!needsName || nameSyncingRef.current) return;
    nameSyncingRef.current = true;
    void loginWithWorkos({
      nickname: suggestedName,
      tzOffsetMinutes: new Date().getTimezoneOffset(),
    })
      .catch(() => undefined)
      .finally(() => {
        nameSyncingRef.current = false;
      });
  }, [needsName, suggestedName, loginWithWorkos]);

  let user: Doc<"users"> | null | undefined;
  if (authLoading || convexLoading) user = undefined;
  else if (!isAuthenticated) user = null;
  else if (me === undefined || me === null) user = undefined;
  else user = me;

  const loading =
    claimError && claiming ? (
      <div className="mx-auto flex min-h-[40vh] flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm text-[#5b5e66]">
          {t("登录成功了，但还没把账号建好：{0}", claimError)}
        </p>
        <button
          type="button"
          onClick={() => {
            setClaimError(null);
            setClaimAttempt((attempt) => attempt + 1);
          }}
          className="btn-dark px-5 py-2 text-sm"
        >
          {t("重试")}
        </button>
      </div>
    ) : undefined;

  const gate = (
    <GateHero>
      <div
        className="anim-rise mt-12 flex w-full max-w-xl flex-col items-center gap-3"
        style={{ animationDelay: "280ms" }}
      >
        <button
          type="button"
          onClick={() => void signIn()}
          className="btn-dark px-7 py-3 text-sm"
        >
          {t("使用 WorkOS 登录 →")}
        </button>
        <p className="text-[11px] text-[#9a958a]">
          {t("用邮箱验证码或 Google / GitHub 等账号登录；还没有账号会直接注册。登录后你的记忆跟着账号走，换设备也在。")}
        </p>
        <button
          type="button"
          onClick={() => {
            try {
              localStorage.setItem("sidecar_trial", "1");
            } catch {
              // ignore storage failures
            }
            window.location.reload();
          }}
          className="text-[11px] text-[#6b6e76] underline decoration-[#c9c2b5] underline-offset-2 transition hover:text-[#101114]"
        >
          {t("先不登录，试用一下（数据只留在这台设备）")}
        </button>
      </div>
    </GateHero>
  );

  return (
    <AppShell
      user={user}
      gate={gate}
      loading={loading}
      onSignOut={() => {
        void signOut();
      }}
    />
  );
}

export default function App() {
  // “先试用” skips the WorkOS gate and uses the device-local sign-in.
  const [trial] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidecar_trial") === "1";
    } catch {
      return false;
    }
  });
  return WORKOS_ENABLED && !trial ? <WorkosRoot /> : <DeviceRoot />;
}
