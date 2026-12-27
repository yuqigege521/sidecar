// Realtime voice chat: microphone → 16 kHz PCM → AssemblyAI streaming
// WebSocket → transcript → ask; speaking interrupts the agent.

import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { downsampleToInt16 } from "../lib/audio";
import { t } from "../lib/i18n";
import { TurnAggregator, type SpeechWord } from "../lib/utterance";
import { nextReconnectAttempt } from "../lib/reconnect";
import { stopSpeaking, isSelfEcho } from "../lib/speech";
import { PERSONA_PAL, type PersonaId } from "./personas";
import { Orb, MicIcon, Equalizer } from "./common";
import { errorMessage, ensureNotifyPermission } from "./commonUtils";

type VoiceStatus = "idle" | "connecting" | "listening";

const ASSEMBLYAI_WS_URL = "wss://streaming.assemblyai.com/v3/ws";

const VOICE_SAMPLE_RATE = 16000;
// AssemblyAI defaults VAD detection to .2. A modest increase reduces
// non-speech noise being treated as a turn without inventing a per-user
// "cough" setting. Transcript evidence below handles short false words.
// https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket
const VAD_THRESHOLD = "0.35";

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
  onSendText,
  onPlaybackEnabledChange,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  persona: PersonaId;
  onToast: (message: string) => void;
  userId?: Id<"users">;
  onSendText: (text: string, spoken?: boolean) => Promise<void>;
  onPlaybackEnabledChange?: (enabled: boolean) => void;
  /** Came here via “语音开聊”: start listening as soon as the panel mounts. */
  autoStart?: boolean;
}) {
  const fetchStreamingToken = useAction(api.voice.streamingToken);
  const sendToAgent = useCallback((text: string) => onSendText(text, true), [onSendText]);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [caption, setCaption] = useState("");
  const [heardCount, setHeardCount] = useState(0);
  const [waitingForMore, setWaitingForMore] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);
  const mountGenerationRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);

  const invalidateVoice = useCallback(() => {
    generationRef.current++;
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    stopRef.current?.();
    stopSpeaking();
    onPlaybackEnabledChange?.(false);
  }, [onPlaybackEnabledChange]);
  useEffect(() => {
    const mount = mountGenerationRef.current + 1;
    mountGenerationRef.current = mount;
    return () => {
      // StrictMode's development cleanup is immediately followed by another
      // setup, not a real unmount. A new mount cancels this cleanup. A real
      // unmount (no following setup) still cancels the pending start/retry.
      window.setTimeout(() => {
        if (mountGenerationRef.current === mount) invalidateVoice();
      }, 0);
    };
  }, [invalidateVoice]);

  const start = async (attempt = 0) => {
    if (attempt === 0) {
      if (status !== "idle") return;
      generationRef.current++;
    }
    const generation = generationRef.current;
    if (!live || generationRef.current !== generation) return;
    onPlaybackEnabledChange?.(true);
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    ensureNotifyPermission();
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast(t("这个浏览器拿不到麦克风，换 Chrome / Edge 试试"));
      return;
    }
    setStatus("connecting");
    if (attempt === 0) {
      setCaption("");
      setHeardCount(0);
    }
    try {
      const { token } = await fetchStreamingToken({
        ...(userId ? { userId } : {}),
      });
      if (generation !== generationRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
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
        vad_threshold: VAD_THRESHOLD,
        encoding: "pcm_s16le",
        speech_model: "assemblyai-stt-3-7-realtime-agent",
        // Check endpoints a little later, and let an unfinished thought survive
        // a longer pause. The client adds a final aggregation grace period.
        min_turn_silence: "700",
        max_turn_silence: "1600",
      });
      const ws = new WebSocket(`${ASSEMBLYAI_WS_URL}?${params.toString()}`);
      ws.binaryType = "arraybuffer";

      const bargedInTurns = new Set<number>();
      const aggregator = new TurnAggregator({
        delayMs: 1800,
        isEcho: isSelfEcho,
        onChange: (text, waiting) => {
          setCaption(text);
          setWaitingForMore(waiting);
        },
        onReady: (text) => {
          setCaption("");
          setWaitingForMore(false);
          setHeardCount((count) => count + 1);
          void sendToAgent(text).catch((error) =>
            onToast(t("发送失败：{0}", errorMessage(error))),
          );
        },
        onIgnored: (kind, pending) => {
          if (pending) {
            setCaption(pending);
          } else {
            setCaption(
              kind === "filler"
                ? t("（听到一声附和，不会单独回复）")
                : t("（听到的是我自己的声音，已忽略）"),
            );
          }
        },
      });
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
        aggregator.clear();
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
            words?: SpeechWord[];
          };
          if (msg.type === "Begin") {
            setStatus("listening");
            if (attempt > 0) setCaption(t("已重新连上，继续听…"));
          } else if (msg.type === "Turn") {
            const transcript = msg.transcript?.trim() ?? "";
            if (!transcript) return;
            const order = typeof msg.turn_order === "number" ? msg.turn_order : -1;
            const kind = aggregator.accept({
              order,
              text: transcript,
              final: Boolean(msg.end_of_turn),
              ...(Array.isArray(msg.words) ? { words: msg.words } : {}),
            });
            // Wait for an actual substantive transcription before treating this
            // as barge-in. SpeechStarted can also be caused by our own speaker;
            // transcriptions known to be echo (and lone fillers) never interrupt.
            if (kind === "speech" && !bargedInTurns.has(order)) {
              bargedInTurns.add(order);
              stopSpeaking();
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
        // The generation is still active only if this was a network drop,
        // not a manual stop, a session end or an unmounted component.
        if (generation !== generationRef.current) return;
        const next = nextReconnectAttempt(attempt);
        if (next) {
          setStatus("connecting");
          setCaption(t("连接中断，{0} 秒后重连…", Math.round(next.delayMs / 1000)));
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            void start(next.attempt);
          }, next.delayMs);
        } else {
          setStatus("idle");
          onToast(t("连接暂时没成功，可以点击重新开始再试一次"));
        }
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

  const stop = useCallback(() => {
    invalidateVoice();
    setStatus("idle");
    setCaption("");
    setWaitingForMore(false);
    setHeardCount(0);
  }, [invalidateVoice]);

  const previousSessionId = useRef(sessionId);
  useEffect(() => {
    if (previousSessionId.current === sessionId) return;
    previousSessionId.current = sessionId;
    // Same component instance, new conversation: stop the old microphone and
    // invalidate any queued reconnection callback before it can send a remark.
    const timer = window.setTimeout(stop, 0);
    return () => window.clearTimeout(timer);
  }, [sessionId, stop]);

  // Ending the conversation stops the microphone stream too.
  useEffect(() => {
    if (live) return;
    // Synchronize the microphone lifecycle after the live→ended transition;
    // keep React state updates outside this effect's synchronous render path.
    const timer = window.setTimeout(stop, 0);
    return () => window.clearTimeout(timer);
  }, [live, stop]);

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
            {waitingForMore
              ? t("停顿中…继续说，会把这几句一起发送")
              : t("已听到 {0} 句 · 说完会稍等一下，继续说的内容会自动合并", heardCount)}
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
