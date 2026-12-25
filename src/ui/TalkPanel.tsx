// Push-to-talk button + typed message box.

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import { stopSpeaking } from "../lib/speech";
import { MicIcon } from "./common";
import { errorMessage, ensureNotifyPermission, uploadBlob } from "./commonUtils";

export function TalkPanel({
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
