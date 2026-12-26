// The header menu for proactive check-ins: on/off, cadence and quiet hours.

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Doc } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import { errorMessage } from "./commonUtils";
import { stopSpeaking } from "../lib/speech";

const CADENCE_OPTIONS = [
  { label: t("偶尔"), minutes: 90 },
  { label: t("常聊"), minutes: 45 },
  { label: t("话痨"), minutes: 20 },
] as const;

/**
 * Header pill that opens the proactive settings: on/off, how often the friend
 * comes back when you're quiet, and the night-time quiet window.
 */
export function ProactiveMenu({
  user,
  onToast,
}: {
  user: Doc<"users">;
  onToast: (message: string) => void;
}) {
  const setProactive = useMutation(api.users.setProactive);
  const setQuietHours = useMutation(api.users.setQuietHours);
  const setAttention = useMutation(api.users.setAttention);
  const quietMode = user.attentionMode === "respond_only";
  const autoAllowed = !quietMode && user.proactiveEnabled !== false;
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
        aria-label={quietMode ? t("安静中，点击设置搭话偏好") : t("主动搭话设置")}
        title={quietMode ? t("只在你主动问时回应") : t("主动搭话设置")}
        className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
          autoAllowed
            ? "border-violet-300 bg-violet-50 text-violet-700"
            : "border-[#e3ddd2] bg-white text-[#8a867c]"
        }`}
      >
        {quietMode ? t("安静中") : autoAllowed ? t("主动搭话 · 开") : t("主动搭话 · 关")}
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
          <div className="mt-3 rounded-xl bg-[#f5f3ee] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-[#101114]">{t("安静模式")}</p>
              <button
                type="button"
                disabled={busy}
                aria-pressed={quietMode}
                aria-label={quietMode ? t("关闭安静模式，恢复主动陪聊") : t("开启安静模式：只在你主动问时回应")}
                onClick={() => {
                  if (!quietMode) stopSpeaking();
                  void run(
                    () => setAttention({ userId: user._id, mode: quietMode ? "normal" : "respond_only" }),
                    quietMode ? t("已关闭安静模式，恢复主动陪聊") : t("已开启安静模式：只在你主动问时回应"),
                  );
                }}
                className="btn-line px-2.5 py-1 text-[11px]"
              >
                {quietMode ? t("恢复主动陪聊") : t("让它安静一点")}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#7c8088]">
              {t("安静时仍然可以主动问它，不会自动看屏评论、搭话或朗读")}
            </p>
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
