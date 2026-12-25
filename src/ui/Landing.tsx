// The home page: greeting, latest proactive line, onboarding, persona picker,
// start actions, demo, cross-conversation search, recent conversations.

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Doc, type Id } from "../../convex/_generated/dataModel";
import { langTag, t } from "../lib/i18n";
import {
  PERSONAS,
  PERSONA_BY_ID,
  PERSONA_PAL,
  FEATURES,
  type PersonaId,
} from "./personas";
import { Orb, MicIcon, PersonaIcon } from "./common";
import { errorMessage, useIsNarrow, notifyBackground } from "./commonUtils";
import { DemoShowcase } from "./DemoShowcase";

export function Landing({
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
      onToast(t("这场对话已从列表删除，云端正在清理消息、截图和文件"));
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
