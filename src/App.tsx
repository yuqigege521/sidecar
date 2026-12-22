import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";

const PERSONAS = [
  {
    id: "friend",
    label: "老友",
    emoji: "🫂",
    desc: "聊心事、陪玩、什么都能聊",
    tile: "bg-gradient-to-br from-violet-500 to-fuchsia-500",
  },
  {
    id: "roast",
    label: "损友",
    emoji: "😏",
    desc: "嘴替吐槽，损但不恶毒",
    tile: "bg-gradient-to-br from-orange-500 to-rose-500",
  },
  {
    id: "commentator",
    label: "解说员",
    emoji: "🎙️",
    desc: "实时解说你的操作",
    tile: "bg-gradient-to-br from-sky-500 to-cyan-400",
  },
  {
    id: "coach",
    label: "教练",
    emoji: "🧢",
    desc: "先损一句，再给建议",
    tile: "bg-gradient-to-br from-emerald-500 to-teal-400",
  },
] as const;

type PersonaId = (typeof PERSONAS)[number]["id"];

const PERSONA_BY_ID: Record<PersonaId, (typeof PERSONAS)[number]> = {
  friend: PERSONAS[0],
  roast: PERSONAS[1],
  commentator: PERSONAS[2],
  coach: PERSONAS[3],
};

const PERSONA_PITCH: Record<PersonaId, number> = {
  friend: 1.0,
  roast: 1.0,
  commentator: 1.18,
  coach: 0.94,
};

const CADENCES = [
  { label: "静默", seconds: 0 },
  { label: "偶尔", seconds: 15 },
  { label: "话痨", seconds: 5 },
] as const;

const FEATURES = ["🎙 语音实时对话", "🖥 屏幕感知", "🧠 长期记忆", "🔭 主动找话题", "🔎 联网搜索"];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
    <span className="rounded-lg border border-white/10 bg-white/[.04] px-2.5 py-1 font-mono text-[13px] tabular-nums text-slate-300">
      {formatClock((end - since) / 1000)}
    </span>
  );
}

function speakText(text: string, persona: PersonaId) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-CN";
  utterance.rate = 1.02;
  utterance.pitch = PERSONA_PITCH[persona];
  const zhVoice = synth
    .getVoices()
    .find((voice) => voice.lang.toLowerCase().startsWith("zh"));
  if (zhVoice) utterance.voice = zhVoice;
  synth.speak(utterance);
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
  if (!response.ok) throw new Error(`上传失败 (${response.status})`);
  const { storageId } = (await response.json()) as {
    storageId: Id<"_storage">;
  };
  return storageId;
}

/* ---------- decorative chrome ---------- */

function Stage() {
  return (
    <div className="stage" aria-hidden="true">
      <div className="stage-grid" />
      <div className="blob anim-blob-1 -left-40 -top-48 h-[36rem] w-[36rem] bg-violet-600/45" />
      <div className="blob anim-blob-2 -right-36 top-[6%] h-[30rem] w-[30rem] bg-cyan-500/25" />
      <div className="blob anim-blob-3 bottom-[-16%] left-[30%] h-[34rem] w-[34rem] bg-fuchsia-500/20" />
    </div>
  );
}

function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 via-indigo-500 to-cyan-400 shadow-[0_10px_30px_-8px_rgba(124,92,255,.85)]"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        width={Math.round(size * 0.58)}
        height={Math.round(size * 0.58)}
        fill="none"
      >
        <path
          d="M4 14v-2a8 8 0 0 1 16 0v2"
          stroke="white"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <rect x="3" y="13" width="4" height="7" rx="2" fill="white" />
        <rect x="17" y="13" width="4" height="7" rx="2" fill="white" />
      </svg>
    </span>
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
  const [cadenceIndex, setCadenceIndex] = useState<number>(1);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const captureFrame = async () => {
    if (busyRef.current || !live) return;
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) {
      onToast("先选择要分享的屏幕 / 标签页");
      return;
    }
    busyRef.current = true;
    setCapturing(true);
    try {
      const maxWidth = 1280;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas unavailable");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.8),
      );
      if (!blob) throw new Error("截屏失败");
      const storageId = await uploadBlob(generateUploadUrl, blob);
      await look({ sessionId, storageId });
    } catch (error) {
      onToast(`抓拍失败：${errorMessage(error)}`);
    } finally {
      busyRef.current = false;
      setCapturing(false);
    }
  };

  const captureRef = useRef(captureFrame);
  captureRef.current = captureFrame;

  const cadenceSeconds = CADENCES[cadenceIndex].seconds;
  useEffect(() => {
    if (!sharing || !live || cadenceSeconds === 0) return;
    const timer = setInterval(() => {
      void captureRef.current();
    }, cadenceSeconds * 1000);
    return () => clearInterval(timer);
  }, [sharing, live, cadenceSeconds]);

  const startShare = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast("这个浏览器不支持屏幕共享，换 Chrome / Edge 试试");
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
      // Grab the first frame soon after sharing starts so the model has a
      // current screenshot even if the user never presses the button.
      setTimeout(() => void captureRef.current(), 900);
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setSharing(false);
      });
    } catch (error) {
      onToast(`没有拿到屏幕：${errorMessage(error)}`);
    }
  };

  const stopShare = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setSharing(false);
  };

  return (
    <section className="glass rounded-3xl p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-400 text-lg shadow-lg">
            🖵
          </span>
          <div>
            <h2 className="text-sm font-bold text-white">屏幕感知</h2>
            <p className="text-[11px] text-slate-500">
              共享后自动抓拍，让它知道你在看什么
            </p>
          </div>
        </div>
        {sharing ? (
          <button
            onClick={stopShare}
            className="btn-ghost rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            停止共享
          </button>
        ) : (
          <button
            onClick={startShare}
            disabled={!live}
            className="btn-primary rounded-xl px-3.5 py-2 text-xs font-bold"
          >
            选择屏幕
          </button>
        )}
      </div>
      <div className="relative mt-4 aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black/50">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className={`h-full w-full object-contain ${sharing ? "" : "hidden"}`}
        />
        {sharing && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-semibold text-rose-300 backdrop-blur">
            <span className="anim-dot h-1.5 w-1.5 rounded-full bg-rose-400" />
            共享中
          </span>
        )}
        {!sharing && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/[.04] text-xl">
              🖥
            </span>
            <p className="text-sm text-slate-400">还没有共享屏幕</p>
            <p className="text-[11px] leading-relaxed text-slate-600">
              点右上角「选择屏幕」，让浏览器选整个屏幕、某个窗口或标签页；共享后会立刻抓第一帧
            </p>
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => void captureFrame()}
          disabled={!live || capturing}
          className="btn-emerald rounded-xl px-4 py-2 text-sm font-bold"
        >
          {capturing ? "它正在看…" : "让它看一眼"}
        </button>
        <div
          className="flex items-center gap-1 rounded-xl border border-white/[.07] bg-white/[.03] p-1 text-[11px]"
          role="group"
          aria-label="自动抓拍频率"
        >
          <span className="px-1.5 text-slate-500">自动</span>
          {CADENCES.map((cadence, index) => (
            <button
              key={cadence.label}
              onClick={() => setCadenceIndex(index)}
              disabled={!live}
              aria-pressed={cadenceIndex === index}
              className={`rounded-lg px-2 py-1 font-medium transition ${
                cadenceIndex === index
                  ? "bg-violet-500/85 text-white shadow"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {cadence.seconds === 0 ? "静默" : `${cadence.seconds}s`}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-slate-600">
        截图只存在你自己的 Convex 部署里，用于这次对话和回看；共享时浏览器顶部会显示提示。
      </p>
    </section>
  );
}

/* ---------- talk panel (push-to-talk + typing) ---------- */

function TalkPanel({
  sessionId,
  live,
  onToast,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  onToast: (message: string) => void;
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
    setSending(true);
    try {
      await ask({ sessionId, text: trimmed });
      setText("");
    } catch (error) {
      onToast(`发送失败：${errorMessage(error)}`);
    } finally {
      setSending(false);
    }
  };

  const handleClip = async (blob: Blob) => {
    setTranscribing(true);
    try {
      const storageId = await uploadBlob(generateUploadUrl, blob);
      const { text: transcript } = await listen({ storageId });
      if (!transcript) {
        onToast("没听清你说了什么，再说一次？");
        return;
      }
      await ask({ sessionId, text: transcript });
    } catch (error) {
      const message = errorMessage(error);
      if (message.includes("ASSEMBLYAI_NOT_CONFIGURED")) {
        onToast("语音输入还没配置 ASSEMBLYAI_API_KEY，先用下面的输入框打字。");
      } else {
        onToast(`语音识别失败：${message}`);
      }
    } finally {
      setTranscribing(false);
    }
  };

  const beginTalk = async () => {
    if (!live || wantRecordingRef.current) return;
    wantRecordingRef.current = true;
    window.speechSynthesis?.cancel();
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
          onToast("说得太短啦，按住多说两句");
          return;
        }
        void handleClip(blob);
      };
      recorder.start();
      setRecording(true);
    } catch (error) {
      wantRecordingRef.current = false;
      onToast(`麦克风打不开：${errorMessage(error)}`);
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
    <section className="glass rounded-3xl p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-white">按住说话 · 或打字</h2>
        <span className="text-[11px] text-slate-500">AssemblyAI 听写</span>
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
        className={`mt-3 w-full select-none rounded-2xl px-4 py-4 text-center text-sm font-bold transition ${
          recording
            ? "scale-[0.99] bg-rose-500 text-white shadow-[0_16px_44px_-14px_rgba(244,63,94,.9)]"
            : "btn-ghost"
        } disabled:opacity-40`}
      >
        {transcribing
          ? "正在听写…"
          : recording
            ? "● 正在听你说…松开结束"
            : "🎤 按住说话（松开发送）"}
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
          placeholder="或者直接打字和它聊…"
          className="glass-input min-w-0 flex-1"
        />
        <button
          type="submit"
          disabled={!live || sending || !text.trim()}
          className="btn-primary rounded-xl px-4 py-2 text-sm font-bold"
        >
          发送
        </button>
      </form>
      <p className="mt-2.5 text-[11px] text-slate-600">
        松手后它会带着最近的屏幕截图和记忆回你一句，并用语音念出来。
      </p>
    </section>
  );
}

/* ---------- chat feed ---------- */

function RemarkCard({
  remark,
  snapshotUrl,
  persona,
}: {
  remark: Doc<"remarks">;
  snapshotUrl?: string | null;
  persona: PersonaId;
}) {
  const meta = PERSONA_BY_ID[persona];
  if (remark.role === "user") {
    return (
      <div className="anim-fade-up flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-gradient-to-br from-indigo-500 to-violet-500 px-4 py-2.5 text-sm leading-relaxed text-white shadow-[0_12px_32px_-14px_rgba(99,102,241,.9)]">
          {remark.text}
        </div>
      </div>
    );
  }
  const isError = remark.text.startsWith("⚠️");
  const isSummary = remark.kind === "summary";
  const isProactive = remark.kind === "proactive";
  const bubbleClass = isError
    ? "border-amber-400/35 bg-amber-500/10 text-amber-100"
    : isSummary
      ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-50"
      : isProactive
        ? "border-violet-400/40 bg-violet-500/12 text-violet-50"
        : "border-white/[.07] bg-white/[.04] text-slate-100";
  const chip =
    "rounded-full border border-white/10 bg-black/25 px-2 py-0.5 text-[10px] font-medium text-slate-300";
  return (
    <div className="anim-fade-up flex gap-3">
      <div
        className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base shadow-lg ${meta.tile}`}
        aria-hidden="true"
      >
        {isSummary ? "🏁" : meta.emoji}
      </div>
      <div
        className={`min-w-0 flex-1 rounded-2xl rounded-tl-md border px-4 py-2.5 text-sm ${bubbleClass}`}
      >
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          {remark.kind === "greeting" && <span className={chip}>开场</span>}
          {remark.kind === "reply" && <span className={chip}>接话</span>}
          {isProactive && (
            <span className="rounded-full border border-violet-300/40 bg-violet-500/25 px-2 py-0.5 text-[10px] font-semibold text-violet-100">
              ✨ 主动搭话
            </span>
          )}
          {isSummary && (
            <span className="rounded-full border border-emerald-300/40 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-100">
              收尾记分卡
            </span>
          )}
          {remark.score !== undefined && !isError && (
            <span className="rounded-full border border-amber-300/30 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200">
              节目效果 {remark.score}/10
            </span>
          )}
          {remark.tags?.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-white/[.06] px-2 py-0.5 text-[10px] text-slate-400"
            >
              #{tag}
            </span>
          ))}
        </div>
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
          {remark.text}
        </p>
        {snapshotUrl && (
          <a href={snapshotUrl} target="_blank" rel="noreferrer">
            <img
              src={snapshotUrl}
              alt="当时的屏幕"
              className="mt-2.5 max-h-28 rounded-xl border border-white/10 object-cover transition hover:border-violet-400/70"
            />
          </a>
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

  useEffect(() => {
    if (!remarks) return;
    const state = spokenRef.current;
    if (state.sessionId !== session._id) {
      state.sessionId = session._id;
      state.lastCreatedAt = 0;
    }
    for (const remark of remarks) {
      if (remark.createdAt <= state.lastCreatedAt) continue;
      state.lastCreatedAt = Math.max(state.lastCreatedAt, remark.createdAt);
      if (
        live &&
        !muted &&
        remark.role === "agent" &&
        !remark.text.startsWith("⚠️")
      ) {
        speakText(remark.text, session.persona);
      }
    }
  }, [remarks, session._id, session.persona, live, muted]);

  useEffect(() => {
    if (!term.trim() || !searchResults) return;
    if (searchResults.length === 0) onToast("没找到说到这个词的点评");
  }, [term, searchResults, onToast]);

  const snapshotUrls = new Map<string, string | null>();
  for (const snapshot of snapshots ?? []) {
    snapshotUrls.set(snapshot._id, snapshot.url);
  }

  const shown = term.trim()
    ? [...(searchResults ?? [])].sort((a, b) => a.createdAt - b.createdAt)
    : (remarks ?? []);
  const totalScore = (remarks ?? []).filter(
    (remark) => remark.role === "agent" && remark.score !== undefined,
  );

  return (
    <section className="glass flex min-h-0 flex-col rounded-3xl p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold text-white">
            {live ? "实时聊天" : "聊天记录"}
          </h2>
          {live && <span className="anim-dot h-2 w-2 rounded-full bg-emerald-400" />}
        </div>
        <div className="flex items-center gap-2">
          {live && (
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                if (next) window.speechSynthesis?.cancel();
              }}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                muted
                  ? "border-white/10 bg-white/[.04] text-slate-400"
                  : "border-violet-400/40 bg-violet-500/15 text-violet-200"
              }`}
            >
              {muted ? "🔇 已静音" : "🔊 自动朗读"}
            </button>
          )}
          <span className="text-[11px] text-slate-500">
            {totalScore.length} 条点评
          </span>
        </div>
      </div>
      {!live && (
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="搜索这场里说过的词…"
          className="glass-input mb-3"
        />
      )}
      <div className="scroll-thin flex max-h-[30rem] min-h-[17rem] flex-col gap-4 overflow-y-auto pr-1.5">
        {shown.length === 0 && (
          <div className="my-auto flex flex-col items-center gap-2 text-center">
            <span className="text-2xl" aria-hidden="true">
              💬
            </span>
            <p className="text-sm text-slate-500">
              {term.trim()
                ? "没有匹配的点评。"
                : live
                  ? "说句话，或者把屏幕分享给它看 —— 它会开口的。"
                  : "这一场没有留下点评。"}
            </p>
          </div>
        )}
        {shown.map((remark) => (
          <RemarkCard
            key={remark._id}
            remark={remark}
            persona={session.persona}
            snapshotUrl={
              remark.snapshotId
                ? snapshotUrls.get(remark.snapshotId)
                : undefined
            }
          />
        ))}
      </div>
      {snapshots && snapshots.length > 0 && (
        <div className="mt-4 flex items-center gap-2 overflow-x-auto border-t border-white/[.06] pt-3">
          <span className="shrink-0 text-[11px] text-slate-500">
            它看过的 {snapshots.length} 张屏幕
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
                  alt="屏幕快照"
                  className="h-12 w-20 rounded-lg border border-white/10 object-cover transition hover:border-violet-400/80"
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

function MemoriesPanel({ userId }: { userId: Id<"users"> }) {
  const memories = useQuery(api.sidecar.listMemories, { userId });
  const deleteMemory = useMutation(api.sidecar.deleteMemory);
  const [open, setOpen] = useState(false);
  const list = memories ?? [];
  const kindLabel = (kind: string) =>
    kind === "event" ? "事件" : kind === "preference" ? "偏好" : "事实";
  const kindColor = (kind: string) =>
    kind === "event"
      ? "border-amber-300/35 bg-amber-400/15 text-amber-200"
      : kind === "preference"
        ? "border-violet-300/35 bg-violet-500/20 text-violet-200"
        : "border-sky-300/35 bg-sky-500/15 text-sky-200";
  return (
    <section className="glass rounded-3xl p-5">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-500 to-pink-500 text-lg shadow-lg">
            🧠
          </span>
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-white">
              它记得的你
              <span className="rounded-full border border-white/10 bg-white/[.06] px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                {list.length}
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">聊过的事会被记下来，可以随时删掉</p>
          </div>
        </div>
        <span
          className={`text-xs text-slate-500 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          ▾
        </span>
      </button>
      {open && (
        <div className="mt-4 flex flex-col gap-2">
          {list.length === 0 && (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-xs text-slate-500">
              还没有记忆。聊聊你自己，它会慢慢记住。
            </p>
          )}
          {list.map((memory) => (
            <div
              key={memory._id}
              className="flex items-start gap-2.5 rounded-xl border border-white/[.06] bg-white/[.025] px-3 py-2 text-xs text-slate-200"
            >
              <span
                className={`mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${kindColor(memory.kind)}`}
              >
                {kindLabel(memory.kind)}
              </span>
              <span className="min-w-0 flex-1 break-words leading-relaxed">
                {memory.text}
              </span>
              <button
                onClick={() => void deleteMemory({ memoryId: memory._id })}
                className="shrink-0 text-slate-600 transition hover:text-rose-400"
                title="忘掉这条"
                aria-label="忘掉这条记忆"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------- voice studio ---------- */

type VoiceStatus = "idle" | "connecting" | "listening";

const ASSEMBLYAI_WS_URL = "wss://streaming.assemblyai.com/v3/ws";
const VOICE_SAMPLE_RATE = 16000;

/** Downsample Float32 mic audio to 16 kHz mono and convert to 16-bit PCM. */
function downsampleToInt16(
  input: Float32Array,
  inRate: number,
  outRate: number,
): Int16Array {
  const toInt16 = (value: number) => {
    const clamped = Math.max(-1, Math.min(1, value));
    return clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  };
  if (outRate >= inRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = toInt16(input[i]);
    return out;
  }
  const ratio = inRate / outRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = toInt16(sum / (end - start));
  }
  return out;
}

/**
 * Real-time voice conversation: mic → 16 kHz PCM → AssemblyAI streaming
 * WebSocket → finalized turns go to `ask` → the agent replies and the feed
 * speaks it. Talking over the agent cancels its speech (barge-in).
 */
function VoiceChatPanel({
  sessionId,
  live,
  onToast,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  onToast: (message: string) => void;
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
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast("这个浏览器拿不到麦克风，换 Chrome / Edge 试试");
      return;
    }
    setStatus("connecting");
    setCaption("");
    setHeardCount(0);
    try {
      const { token } = await fetchStreamingToken({});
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
            window.speechSynthesis?.cancel();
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
                setHeardCount((count) => count + 1);
                void ask({
                  sessionId,
                  text: msg.transcript.trim(),
                  spoken: true,
                }).catch((error) => onToast(`发送失败：${errorMessage(error)}`));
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
        onToast("语音连接出错了，检查一下麦克风和网络再试");
      };
      ws.onclose = () => {
        teardown();
        setStatus("idle");
      };
    } catch (error) {
      const message = errorMessage(error);
      onToast(
        message.includes("ASSEMBLYAI_NOT_CONFIGURED")
          ? "语音对话还没配置 ASSEMBLYAI_API_KEY"
          : `开启语音对话失败：${message}`,
      );
      setStatus("idle");
    }
  };

  const stop = () => {
    stopRef.current?.();
    setStatus("idle");
    window.speechSynthesis?.cancel();
  };

  const statusTone =
    status === "listening"
      ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
      : status === "connecting"
        ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
        : "border-white/10 bg-white/[.04] text-slate-400";
  const statusText =
    status === "listening" ? "正在听" : status === "connecting" ? "连接中" : "未开启";

  return (
    <section className="glass anim-fade-up overflow-hidden rounded-3xl">
      <div className="relative flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center">
        <div
          className="pointer-events-none absolute -left-24 -top-28 h-72 w-72 rounded-full bg-violet-600/25 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-28 -right-16 h-64 w-64 rounded-full bg-cyan-500/15 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative flex min-w-0 flex-1 items-center gap-4 sm:gap-5">
          <div className="relative grid h-20 w-20 shrink-0 place-items-center sm:h-24 sm:w-24">
            {status === "listening" && (
              <>
                <span className="orb-ring anim-ripple" aria-hidden="true" />
                <span
                  className="orb-ring anim-ripple"
                  style={{ animationDelay: "0.7s" }}
                  aria-hidden="true"
                />
              </>
            )}
            <div className="orb h-16 w-16 sm:h-[4.5rem] sm:w-[4.5rem]">
              <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" fill="white" />
                <path
                  d="M5 11a7 7 0 0 0 14 0"
                  stroke="white"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path d="M12 18v3" stroke="white" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold tracking-tight text-white sm:text-lg">
                语音对话
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusTone}`}
              >
                {status === "listening" && (
                  <span className="anim-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                )}
                {statusText}
              </span>
            </div>
            <p className="mt-1.5 truncate text-sm text-slate-200 sm:text-[15px]">
              {caption
                ? `“${caption}”`
                : status === "listening"
                  ? "在听，说点什么吧…"
                  : status === "connecting"
                    ? "正在连上耳朵…"
                    : "点右边的按钮，直接开口和它说话。"}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              已听到 {heardCount} 句 · 实时识别 AssemblyAI · 你一开口就会打断它 · 外放建议戴耳机
            </p>
          </div>
        </div>
        <div className="relative flex items-center gap-3 lg:shrink-0">
          {status === "idle" ? (
            <button
              onClick={() => void start()}
              disabled={!live}
              className="btn-primary w-full rounded-2xl px-6 py-3.5 text-sm font-bold sm:w-auto"
            >
              🎙 开始语音对话
            </button>
          ) : (
            <>
              <Equalizer live={status === "listening"} />
              <button
                onClick={stop}
                className="btn-danger w-full rounded-2xl px-5 py-3.5 text-sm font-bold sm:w-auto"
              >
                {status === "connecting" ? "取消" : "结束语音"}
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
}: {
  sessionId: Id<"sessions">;
  onBack: () => void;
  onToast: (message: string) => void;
}) {
  const session = useQuery(api.sidecar.getSession, { sessionId });
  const endSession = useMutation(api.sidecar.endSession);
  const suggestNow = useAction(api.proactive.suggestNow);
  const [ending, setEnding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  if (session === undefined) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-3 text-sm text-slate-500">
        <span className="anim-dot h-2 w-2 rounded-full bg-violet-400" />
        加载中…
      </div>
    );
  }
  if (session === null) {
    return (
      <div className="p-10 text-center text-sm text-slate-400">
        <p>找不到这场会话。</p>
        <button onClick={onBack} className="mt-3 underline">
          回到首页
        </button>
      </div>
    );
  }
  const live = session.status === "live";
  const meta = PERSONA_BY_ID[session.persona];
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 pb-24 pt-6 sm:px-6">
      <div className="anim-fade-up flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          onClick={onBack}
          className="btn-ghost rounded-xl px-3 py-1.5 text-xs font-medium"
        >
          ← 返回
        </button>
        <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
          {session.title}
        </h1>
        <span
          className={`flex h-7 w-7 items-center justify-center rounded-lg text-sm shadow ${meta.tile}`}
          aria-hidden="true"
        >
          {meta.emoji}
        </span>
        <span className="text-xs text-slate-400">{meta.label}</span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
            live
              ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
              : "border-white/10 bg-white/[.04] text-slate-400"
          }`}
        >
          {live && <span className="anim-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />}
          {live ? "直播中" : "已结束"}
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
                  onToast(`找话题失败：${errorMessage(error)}`);
                } finally {
                  setSuggesting(false);
                }
              }}
              className="btn-violet rounded-xl px-3.5 py-2 text-xs font-bold"
            >
              {suggesting ? "正在想话题…" : "✨ 让它找个话题"}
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
                  onToast(`结束失败：${errorMessage(error)}`);
                  setEnding(false);
                }
              }}
              className="btn-danger rounded-xl px-3.5 py-2 text-xs font-bold"
            >
              {ending ? "正在收尾…" : "结束这场 · 出记分卡"}
            </button>
          )}
        </div>
      </div>
      {!live && (
        <p className="glass-soft rounded-2xl px-4 py-3 text-xs text-slate-400">
          这场已经结束了。下面是它看过的屏幕和留下的记分卡；想看新的吐槽就回首页开一场新的。
        </p>
      )}
      <VoiceChatPanel sessionId={sessionId} live={live} onToast={onToast} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Feed session={session} onToast={onToast} />
          <TalkPanel sessionId={sessionId} live={live} onToast={onToast} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <ScreenPanel sessionId={sessionId} live={live} onToast={onToast} />
          {session.userId ? <MemoriesPanel userId={session.userId} /> : null}
        </div>
      </div>
    </div>
  );
}

/* ---------- landing ---------- */

function Landing({
  user,
  onCreated,
  onToast,
}: {
  user: Doc<"users">;
  onCreated: (sessionId: Id<"sessions">) => void;
  onToast: (message: string) => void;
}) {
  const ensureSession = useMutation(api.sidecar.ensureSession);
  const sessions = useQuery(api.sidecar.listSessions, { userId: user._id });
  const [persona, setPersona] = useState<PersonaId>("friend");
  const [title, setTitle] = useState("");
  const [starting, setStarting] = useState(false);

  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const sessionId = await ensureSession({
        userId: user._id,
        persona,
        title: title.trim() || undefined,
      });
      onCreated(sessionId);
    } catch (error) {
      onToast(`进入聊天失败：${errorMessage(error)}`);
    } finally {
      setStarting(false);
    }
  };

  const hour = new Date().getHours();
  const greeting =
    hour < 6 ? "凌晨好" : hour < 12 ? "上午好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
      <section className="anim-fade-up">
        <p className="eyebrow">Sidecar Studio</p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-[2.6rem] sm:leading-[1.08]">
          <span className="text-gradient">
            {greeting}，{user.nickname}
          </span>
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-400 sm:text-base">
          挑一个今天想陪你的人格。可以对着它说话，也可以打字；让它看一眼你的屏幕，它会记住你聊过的事，隔一会儿还会主动回来搭话。
        </p>
      </section>

      <section
        className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="选择人格"
      >
        {PERSONAS.map((item, index) => {
          const selected = persona === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setPersona(item.id)}
              aria-pressed={selected}
              style={{ animationDelay: `${index * 60}ms` }}
              className={`hover-lift anim-fade-up group relative overflow-hidden rounded-2xl p-5 text-left ${
                selected
                  ? "border border-violet-400/70 bg-gradient-to-b from-violet-500/20 to-white/[.02] shadow-[0_24px_60px_-24px_rgba(124,92,255,.85)]"
                  : "glass-soft hover:border-white/20"
              }`}
            >
              {selected && (
                <span className="hairline absolute inset-x-0 top-0" aria-hidden="true" />
              )}
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-xl text-xl shadow-lg ${item.tile}`}
                aria-hidden="true"
              >
                {item.emoji}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <span className="text-base font-semibold text-white">{item.label}</span>
                {selected ? (
                  <span className="rounded-full border border-violet-300/40 bg-violet-500/20 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                    当前
                  </span>
                ) : item.id === "friend" ? (
                  <span className="rounded-full bg-white/[.06] px-2 py-0.5 text-[10px] text-slate-400">
                    推荐
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{item.desc}</p>
            </button>
          );
        })}
      </section>

      <section className="glass anim-fade-up mt-6 flex flex-col gap-3 rounded-3xl p-4 sm:flex-row sm:items-center sm:p-5">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="给这场对话起个名字（可选，比如“周末夜聊”）"
          aria-label="对话名字"
          className="glass-input flex-1"
        />
        <button
          onClick={() => void start()}
          disabled={starting}
          className="btn-primary rounded-2xl px-6 py-3 text-sm font-bold"
        >
          {starting ? "正在进入…" : "开始聊天 →"}
        </button>
      </section>
      <ul className="mt-4 flex flex-wrap gap-2 text-[11px] text-slate-400">
        {FEATURES.map((feature) => (
          <li
            key={feature}
            className="rounded-full border border-white/[.07] bg-white/[.03] px-2.5 py-1"
          >
            {feature}
          </li>
        ))}
      </ul>

      <section className="mt-10">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-slate-300">
            最近的对话
          </h2>
          <span className="text-[11px] text-slate-500">
            {(sessions ?? []).length} 场
          </span>
        </div>
        <div className="mt-3 flex flex-col gap-2">
          {(sessions ?? []).length === 0 && (
            <div className="glass-soft rounded-2xl px-4 py-5 text-sm text-slate-500">
              还没有对话，挑好人格点「开始聊天」就行。
            </div>
          )}
          {(sessions ?? []).map((session) => {
            const meta = PERSONA_BY_ID[session.persona];
            return (
              <button
                key={session._id}
                onClick={() => onCreated(session._id)}
                className="glass-soft hover-lift flex items-center gap-3 rounded-2xl px-4 py-3 text-left"
              >
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-xl text-base shadow ${meta.tile}`}
                  aria-hidden="true"
                >
                  {meta.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-100">
                    {session.title}
                  </span>
                  <span className="block text-[11px] text-slate-500">
                    {new Date(session.startedAt).toLocaleString()} · {meta.label}
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] ${
                    session.status === "live"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-white/[.05] text-slate-400"
                  }`}
                >
                  {session.status === "live" ? "进行中" : "已结束"}
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  →
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/* ---------- app shell ---------- */

export default function App() {
  const [selectedId, setSelectedId] = useState<Id<"sessions"> | null>(null);
  const [toast, setToast] = useState<string | null>(null);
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

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <div className="relative min-h-screen text-slate-100">
      <Stage />
      <header className="sticky top-0 z-40 border-b border-white/[.06] bg-[#05060b]/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-4 sm:px-6">
          <BrandMark size={36} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-bold tracking-tight text-white">
                Sidecar
              </span>
              <span className="rounded-full border border-white/10 bg-white/[.05] px-1.5 py-px text-[10px] font-medium text-slate-400">
                旁白
              </span>
            </div>
            <p className="hidden truncate text-[10.5px] text-slate-500 sm:block">
              看得见你屏幕、记得你、会主动找你的语音搭子
            </p>
          </div>
          {user ? (
            <div className="ml-auto flex items-center gap-2.5">
              <span className="hidden text-sm text-slate-300 sm:inline">
                {user.nickname}
              </span>
              <span
                className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-violet-500 via-indigo-500 to-cyan-400 text-sm font-bold text-white shadow-lg"
                aria-hidden="true"
              >
                {user.nickname.slice(0, 1)}
              </span>
            </div>
          ) : null}
        </div>
      </header>
      <main>
        {user === undefined ? (
          <p className="p-10 text-center text-sm text-slate-500">加载中…</p>
        ) : user === null ? (
          <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-10">
            <div className="anim-fade-up w-full max-w-xl">
              <div className="text-center">
                <div className="anim-float mx-auto inline-flex">
                  <BrandMark size={76} />
                </div>
                <h1 className="text-gradient mt-6 text-4xl font-extrabold tracking-tight sm:text-5xl">
                  你好，我是 Sidecar
                </h1>
                <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate-400 sm:text-[15px]">
                  一个用语音陪你聊天的搭子：看得见你的屏幕，记得你说过的事，隔一会儿还会主动回来找你搭话。
                </p>
              </div>
              <div className="glass mt-8 rounded-3xl p-6 sm:p-7">
                <label
                  htmlFor="nickname"
                  className="text-xs font-medium text-slate-400"
                >
                  我该怎么称呼你？
                </label>
                <form
                  className="mt-2 flex flex-col gap-3 sm:flex-row"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (loggingIn) return;
                    setLoggingIn(true);
                    try {
                      await login({
                        deviceId,
                        nickname: nickname.trim() || "朋友",
                      });
                    } catch (error) {
                      setToast(`进入失败：${errorMessage(error)}`);
                    } finally {
                      setLoggingIn(false);
                    }
                  }}
                >
                  <input
                    id="nickname"
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    placeholder="随便起一个称呼…"
                    autoComplete="nickname"
                    className="glass-input flex-1"
                  />
                  <button
                    type="submit"
                    disabled={loggingIn}
                    className="btn-primary rounded-2xl px-6 py-3 text-sm font-bold"
                  >
                    {loggingIn ? "正在进入…" : "进入我的搭子 →"}
                  </button>
                </form>
                <div className="mt-5 flex flex-wrap justify-center gap-2 text-[11px] text-slate-400">
                  {FEATURES.map((feature) => (
                    <span
                      key={feature}
                      className="rounded-full border border-white/[.07] bg-white/[.03] px-2.5 py-1"
                    >
                      {feature}
                    </span>
                  ))}
                </div>
              </div>
              <p className="mt-5 text-center text-[11px] text-slate-500">
                你的搭子会记住你聊过的事；「它记得的你」面板里可以随时删掉任何一条。
              </p>
            </div>
          </div>
        ) : selectedId ? (
          <SessionView
            sessionId={selectedId}
            onBack={() => setSelectedId(null)}
            onToast={setToast}
          />
        ) : (
          <Landing user={user} onCreated={setSelectedId} onToast={setToast} />
        )}
      </main>
      {toast && (
        <div className="anim-fade-up fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/10 bg-slate-900/90 px-5 py-2.5 text-sm text-slate-100 shadow-2xl backdrop-blur-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
