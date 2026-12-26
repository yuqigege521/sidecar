// Signed-in chrome: header (language toggle, proactive menu, nickname, account
// button, sign out), toast, view switching and global error reporting.

import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Doc, type Id } from "../../convex/_generated/dataModel";
import {
  getLang,
  setLang,
  t,
  type Lang,
} from "../lib/i18n";
import { getDesktopBridge } from "../lib/desktop";
import { stopSpeaking } from "../lib/speech";
import { isAuthCallbackPath } from "../lib/authRedirect";
import { readSessionSelection, sessionPath, sessionIdFromPath } from "../lib/sessionRoute";
import { BrandMark } from "./common";
import { errorMessage, clearUnread } from "./commonUtils";
import { SessionView } from "./SessionView";
import { Landing } from "./Landing";
import { ProfileView } from "./ProfileView";
import { type Gate } from "./Auth";
import { ProactiveMenu } from "./ProactiveMenu";

/** Page chrome shared by both sign-in modes. */
/** 中文 / English switch: stores the choice, tells the server (so replies
    follow the language too) and reloads so every t() call is re-evaluated. */
export function LanguageToggle({ userId }: { userId?: Id<"users"> }) {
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

export function AppShell({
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
  const [selectedId, setSelectedId] = useState<Id<"sessions"> | null>(() =>
    readSessionSelection(),
  );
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
    stopSpeaking();
    setAutoVoice(Boolean(options?.voice));
    setSelectedId(sessionId);
  };
  const closeSession = () => {
    stopSpeaking();
    window.history.replaceState(null, "", "/");
    setSelectedId(null);
    setAutoVoice(false);
  };
  const openProfile = () => {
    stopSpeaking();
    window.history.replaceState(null, "", "/");
    setProfileOpen(true);
  };
  const signOut = () => {
    stopSpeaking();
    window.history.replaceState(null, "", "/");
    onSignOut?.();
  };
  const setNickname = useMutation(api.users.setNickname);
  const reportClientError = useMutation(api.errors.reportClient);
  const heartbeat = useMutation(api.engagement.heartbeat);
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

  // Remember actual app activity, not just the last login, for proactive
  // eligibility. No audio is sent along with this lightweight heartbeat.
  useEffect(() => {
    if (!userId || user?.proactiveEnabled === false) return;
    const send = () => {
      void heartbeat({ userId }).catch(() => undefined);
    };
    send();
    const interval = window.setInterval(send, 30_000);
    return () => window.clearInterval(interval);
  }, [heartbeat, userId, user?.proactiveEnabled]);

  // Open sessions as stable links; no reload or external redirect is involved.
  useEffect(() => {
    // This effect runs before AuthKit initializes. Keep code/state intact for it.
    if (isAuthCallbackPath(window.location.pathname)) return;
    const target = selectedId && !profileOpen ? sessionPath(selectedId) : "/";
    if (window.location.pathname !== target) {
      window.history.pushState(null, "", target);
    }
  }, [selectedId, profileOpen]);

  useEffect(() => {
    const onPopState = () => {
      stopSpeaking();
      setSelectedId(sessionIdFromPath(window.location.pathname));
      setProfileOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // With user._id as the shell's key, React resets conversation state and UI
  // overlays automatically on an account change instead of syncing them in an effect.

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
                onClick={openProfile}
                title={t("个人中心 · 用量")}
                className="hidden shrink-0 rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76] transition hover:border-[#101114] hover:text-[#101114] sm:inline-block"
              >
                {t("个人中心")}
              </button>
              <button
                type="button"
                onClick={openProfile}
                title={t("个人中心")}
                aria-label={t("个人中心")}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#101114] text-xs font-bold text-white transition hover:opacity-85"
              >
                {user.nickname.slice(0, 1)}
              </button>
              {onSignOut ? (
                <button
                  type="button"
                  onClick={signOut}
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
            onSignOut={signOut}
          />
        ) : selectedId ? (
          <SessionView
            sessionId={selectedId}
            autoVoice={autoVoice}
            onBack={closeSession}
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
