// Realtime voice chat: microphone → 16 kHz PCM → AssemblyAI streaming
// WebSocket → transcript → ask; speaking interrupts the agent.

import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { downsampleToInt16 } from "../lib/audio";
import { t } from "../lib/i18n";
import { stopSpeaking, isSelfEcho } from "../lib/speech";
import { PERSONA_PAL, type PersonaId } from "./personas";
import {
  errorMessage,
  ensureNotifyPermission,
  Orb,
  MicIcon,
  Equalizer,
} from "./common";

type VoiceStatus = "idle" | "connecting" | "listening";

const ASSEMBLYAI_WS_URL = "wss://streaming.assemblyai.com/v3/ws";

const VOICE_SAMPLE_RATE = 16000;

/**
 * Real-time voice conversation: mic → 16 kHz PCM → AssemblyAI streaming
 * WebSocket → finalized turns go to `ask` → the agent replies and the feed
 * speaks it. Talking over the agent cancels its speech (barge-in).
 */
export function VoiceChatPanel({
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
