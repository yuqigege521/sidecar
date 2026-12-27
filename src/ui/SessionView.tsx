// The conversation screen: header (title, persona select, proactive trigger,
// end session), voice panel, feed, talk panel, screen panel, memories.

import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import {
  PERSONAS,
  PERSONA_BY_ID,
  PERSONA_PAL,
  type PersonaId,
} from "./personas";
import { Orb, SparkleIcon } from "./common";
import { Elapsed } from "./Elapsed";
import { errorMessage } from "./commonUtils";
import { ScreenPanel } from "./ScreenPanel";
import { readSharedFramePair } from "../lib/frameBuffer";
import { wantsVisualContext } from "../lib/imageNeeds";
import { uploadFramePair, type UploadedFramePair } from "./frameUpload";
import { TalkPanel } from "./TalkPanel";
import { Feed } from "./Feed";
import { MemoriesPanel } from "./MemoriesPanel";
import { VoiceChatPanel } from "./VoiceChatPanel";

export function SessionView({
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
  const attention = useQuery(
    api.users.getAttention,
    session?.userId ? { userId: session.userId } : "skip",
  );
  const endSession = useMutation(api.sidecar.endSession);
  const setPersona = useMutation(api.sidecar.setPersona);
  const renameSession = useMutation(api.sidecar.renameSession);
  const suggestNow = useAction(api.proactive.suggestNow);
  const ask = useAction(api.sidecar.ask);
  const generateUploadUrl = useMutation(api.sidecar.generateUploadUrl);
  const discardUploads = useMutation(api.sidecar.discardUploads);
  const discard = async (ids: Id<"_storage">[]): Promise<void> => { await discardUploads({ sessionId, storageIds: ids }); };
  const [switchingPersona, setSwitchingPersona] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const [ending, setEnding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [speechEnabled, setSpeechEnabled] = useState(true);

  const sendUserText = async (text: string, spoken = false) => {
    // An explicit new turn re-enables output, without starting another one of
    // the speech generations that was superseded by ending voice.
    setSpeechEnabled(true);
    const visualIntent = wantsVisualContext(text);
    let framePair: UploadedFramePair | undefined;
    if (visualIntent) {
      try {
        const pair = await readSharedFramePair(sessionId);
        if (pair?.current) {
          framePair = await uploadFramePair(pair, generateUploadUrl, discard);
        }
      } catch {
        // The user's question is still useful if a frame is unavailable.
        framePair = undefined;
        onToast(t("没有读到当前画面，这次先按文字回答"));
      }
    }
    await ask({ sessionId, text, spoken, clientRequestId: crypto.randomUUID(), ...(visualIntent ? { visualIntent: true } : {}), ...(framePair ? { framePair } : {}) });
  };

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
            onSubmit={(event) => {
              event.preventDefault();
              void (async () => {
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
              })();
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
              onChange={(event) => {
                void (async () => {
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
                })();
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
              onClick={() => {
                void (async () => {
                setSuggesting(true);
                try {
                  const result = await suggestNow({ sessionId });
                  if (!result.spoken) onToast(result.text);
                } catch (error) {
                  onToast(t("找话题失败：{0}", errorMessage(error)));
                } finally {
                  setSuggesting(false);
                }
                })();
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
              onClick={() => {
                void (async () => {
                setEnding(true);
                try {
                  await endSession({ sessionId });
                } catch (error) {
                  onToast(t("结束失败：{0}", errorMessage(error)));
                  setEnding(false);
                }
                })();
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
        onSendText={sendUserText}
        onPlaybackEnabledChange={setSpeechEnabled}
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Feed session={session} onToast={onToast} autoEnabled={attention?.enabled === true} speechEnabled={speechEnabled} />
          <TalkPanel sessionId={sessionId} live={live} onToast={onToast} userId={session.userId} onSendText={sendUserText} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <ScreenPanel
            sessionId={sessionId}
            live={live}
            autoEnabled={attention?.enabled === true}
            onToast={onToast}
          />
          {session.userId ? (
            <MemoriesPanel userId={session.userId} onCleared={onBack} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ---------- homepage demo ---------- */
