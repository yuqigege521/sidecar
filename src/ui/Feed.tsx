// The live conversation feed: remarks list, in-session search, sentence-by-
// sentence speech of streamed replies, regenerate, screenshot strip.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Doc } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import { sentencePrefix } from "../lib/speak";
import { getDesktopBridge, type FocusBox } from "../lib/desktop";
import {
  stopSpeaking,
  speakText,
  enqueueSpeech,
  type TtsSpeak,
} from "../lib/speech";
import { PERSONA_PAL, PERSONA_RING } from "./personas";
import { Orb, PersonaIcon } from "./common";
import { errorMessage, notifyBackground, clearUnread } from "./commonUtils";
import { allowsAgentInterruption } from "../lib/interruptions";
import { VoicePicker } from "./VoicePicker";
import { RemarkCard } from "./Remark";

export function Feed({
  session,
  onToast,
  autoEnabled,
  speechEnabled = true,
}: {
  session: Doc<"sessions">;
  onToast: (message: string) => void;
  autoEnabled: boolean;
  speechEnabled?: boolean;
}) {
  const live = session.status === "live";
  const rawTtsSpeak = useAction(api.tts.speak);
  // Book synthesized speech to this session's user (usage stats).
  const ttsSpeak: TtsSpeak = useCallback<TtsSpeak>(
    (args) =>
      rawTtsSpeak({
        ...args,
        ...(session.userId ? { userId: session.userId } : {}),
      }),
    [rawTtsSpeak, session.userId],
  );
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
  const snapshotMeta = useMemo(() => {
    const result = new Map<string, { url: string | null; displayId?: string }>();
    for (const snapshot of snapshots ?? []) {
      result.set(snapshot._id, { url: snapshot.url, displayId: snapshot.displayId });
    }
    return result;
  }, [snapshots]);
  const spokenRef = useRef<{
    sessionId: string | null;
    lastCreatedAt: number;
  }>({ sessionId: null, lastCreatedAt: 0 });
  // Per remark: how many characters were already handed to the voice (a
  // streamed reply grows sentence by sentence), and which ones were announced.
  const spokenCharsRef = useRef<Map<string, number>>(new Map());
  const announcedRef = useRef<Set<string>>(new Set());
  // Ending voice is not a pause button: do not resume an old pending sentence
  // when a later user turn re-enables speech.
  const speechCancelledRef = useRef<Set<string>>(new Set());

  // Ending voice also disables the remainder of the already requested reply.
  // Without this latch, a model chunk landing just after stop could speak even
  // though the current audio and queue were cancelled correctly.
  useEffect(() => {
    if (!live || !speechEnabled) {
      stopSpeaking();
      clearUnread();
      for (const remark of remarks ?? []) {
        if (remark.role === "agent") speechCancelledRef.current.add(remark._id);
      }
    }
  }, [live, speechEnabled, remarks]);
  useEffect(() => {
    if (!autoEnabled) {
      stopSpeaking();
      clearUnread();
    }
  }, [autoEnabled]);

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
      speechCancelledRef.current.clear();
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
    if (!live || muted || !speechEnabled) return;
    for (const remark of remarks) {
      if (remark.role !== "agent" || remark.text.startsWith("⚠️")) continue;
      if (speechCancelledRef.current.has(remark._id)) continue;
      if (!allowsAgentInterruption(remark.kind, autoEnabled)) continue;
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
            PERSONA_RING[session.persona], remark.snapshotId ? snapshotMeta.get(remark.snapshotId)?.displayId : undefined,
          );
        }
        notifyBackground(remark.text);
      }
    }
  }, [remarks, snapshotMeta, ttsSpeak, session._id, session.persona, live, muted, autoEnabled, speechEnabled]);

  useEffect(() => {
    if (!term.trim() || !searchResults) return;
    if (searchResults.length === 0) onToast(t("没找到说到这个词的点评"));
  }, [term, searchResults, onToast]);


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
                  ? snapshotMeta.get(remark.snapshotId)?.url
                  : undefined)
              }
              snapshotDisplayId={remark.snapshotId
                ? snapshotMeta.get(remark.snapshotId)?.displayId
                : undefined}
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
              onClick={() => {
                void (async () => {
                if (regenerating) return;
                setRegenerating(true);
                try {
                  await regenerate({ sessionId: session._id });
                } catch (error) {
                  onToast(t("重说失败：{0}", errorMessage(error)));
                } finally {
                  setRegenerating(false);
                }
                })();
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
