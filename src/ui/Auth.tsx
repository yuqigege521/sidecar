// Entry points: device-mode nickname sign-in and WorkOS AuthKit sign-in,
// sharing the gate hero.

import { useEffect, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../../convex/_generated/api";
import { type Doc } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import { authCleanupUrl } from "../lib/authRedirect";
import { FEATURES } from "./personas";
import { errorMessage, OrbHero } from "./common";
import { DemoShowcase } from "./DemoShowcase";
import { AppShell } from "./AppShell";

// WorkOS AuthKit is enabled when a client id is baked in at build time
// (src/main.tsx then wraps the app in AuthKitProvider). Without it the app
// falls back to the device-based nickname sign-in.
export const WORKOS_ENABLED = Boolean(import.meta.env.VITE_WORKOS_CLIENT_ID);

/** A human name from the AuthKit profile: full name, else the email's local part. */
export function workosDisplayName(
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

export type Gate = React.ReactNode;

/** Hero + orbs + feature chips shown while signed out. */
export function GateHero({ children }: { children: React.ReactNode }) {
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

/** Device-based nickname sign-in (no accounts): the original mode. */
export function DeviceRoot() {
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
        onSubmit={(event) => {
          void (async () => {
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
          })();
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
export function WorkosRoot() {
  const { signIn, signOut, isLoading: authLoading, user: profile } = useAuth();
  const { isLoading: convexLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const loginWithWorkos = useMutation(api.users.loginWithWorkos);
  const [claimAttempt, setClaimAttempt] = useState(0);
  const [claimError, setClaimError] = useState<string | null>(null);
  const suggestedName = workosDisplayName(profile);

  // The successful callback is cleaned in AuthKitProvider. Also handle failed
  // exchanges, cancelled requests, or someone opening /callback directly.
  useEffect(() => {
    if (authLoading) return;
    const home = authCleanupUrl(window.location.href);
    if (home) window.history.replaceState(null, "", home);
  }, [authLoading]);

  // First sign-in: create the Convex user row for this WorkOS identity.
  const claiming = isAuthenticated && me === null;
  useEffect(() => {
    if (!claiming) return;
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
