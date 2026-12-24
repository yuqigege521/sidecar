// One line in the feed and the screenshot it may point at: focus ring,
// thumbnail/lightbox, chips (intent, score, tags) and the pointing overlay.

import { useState } from "react";
import { type Doc } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import { getDesktopBridge, type DesktopBridge, type FocusBox } from "../lib/desktop";
import { PERSONA_PAL, PERSONA_RING, type PersonaId } from "./personas";
import {
  Orb,
  PersonaIcon,
  FlagIcon,
  SparkleIcon,
  CloseIcon,
} from "./common";

/** Ring drawn over a screenshot at the normalized box the remark points at. */
export function FocusRing({
  focus,
  className = "",
}: {
  focus: FocusBox;
  className?: string;
}) {
  return (
    <span
      className={`pointer-events-none absolute rounded-full border-[3px] border-rose-500 shadow-[0_0_0_3px_rgba(244,63,94,0.25)] ${className}`}
      style={{
        left: `${focus.x * 100}%`,
        top: `${focus.y * 100}%`,
        width: `${focus.w * 100}%`,
        height: `${focus.h * 100}%`,
      }}
      aria-hidden="true"
    />
  );
}

/**
 * A screenshot attached to a remark. Shows the box the remark points at, can
 * be zoomed, and (in the desktop app) can be pointed at on the real screen.
 */
export function RemarkShot({
  url,
  focus,
  text,
  ringColor,
}: {
  url: string;
  focus?: FocusBox;
  text: string;
  ringColor?: string;
}) {
  const [zoom, setZoom] = useState(false);
  const [desktop] = useState<DesktopBridge | null>(() => getDesktopBridge());
  const canPoint = Boolean(desktop?.point && focus);
  return (
    <>
      <span className="relative mt-2.5 inline-flex flex-wrap items-start gap-2">
        <button
          type="button"
          onClick={() => setZoom(true)}
          className="relative block cursor-zoom-in"
          title={t("点开看大图")}
          aria-label={t("放大这张屏幕截图")}
        >
          <img
            src={url}
            alt={t("当时的屏幕")}
            className="block h-auto max-h-40 w-auto max-w-full rounded-xl border border-[#e3ddd2] transition hover:border-[#101114]"
          />
          {focus && <FocusRing focus={focus} className={zoom ? "" : "anim-breathe"} />}
        </button>
        {canPoint && (
          <button
            type="button"
            onClick={() => desktop?.point?.(focus as FocusBox, text, ringColor)}
            className="rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:border-rose-400"
          >
            {t("在屏幕上指出来")}
          </button>
        )}
      </span>
      {zoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101114]/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t("屏幕截图放大")}
          onClick={() => setZoom(false)}
        >
          <div className="flex max-h-full max-w-full flex-col items-center gap-3">
            <div className="relative">
              <img
                src={url}
                alt={t("当时的屏幕（放大）")}
                className="max-h-[82vh] max-w-[92vw] rounded-2xl border border-white/20 object-contain shadow-2xl"
              />
              {focus && <FocusRing focus={focus} className="border-[5px]" />}
            </div>
            {focus && (
              <p className="max-w-[92vw] rounded-full bg-black/65 px-4 py-1.5 text-center text-sm text-white">
                {text}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setZoom(false)}
            className="absolute right-5 top-5 grid h-9 w-9 place-items-center rounded-full bg-white/90 text-[#101114]"
            aria-label={t("关闭")}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      )}
    </>
  );
}

export function RemarkCard({
  remark,
  snapshotUrl,
  persona,
}: {
  remark: Doc<"remarks"> & { snapshotUrl?: string | null };
  snapshotUrl?: string | null;
  persona: PersonaId;
}) {
  if (remark.role === "user") {
    return (
      <div className="anim-rise flex justify-end">
        <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-[#101114] px-4 py-2.5 text-sm leading-relaxed text-white">
          {remark.text}
        </div>
      </div>
    );
  }
  const isError = remark.text.startsWith("⚠️");
  const isSummary = remark.kind === "summary";
  const isProactive = remark.kind === "proactive";
  // Error lines are kept in the data with a warning marker; show them cleanly.
  const displayText = isError ? remark.text.replace(/^⚠️\s*/, "") : remark.text;
  const bubbleClass = isError
    ? "border-amber-300/70 bg-amber-50 text-amber-900"
    : isSummary
      ? "border-emerald-300/70 bg-emerald-50 text-emerald-950"
      : isProactive
        ? "border-violet-300/70 bg-violet-50 text-violet-950"
        : "border-[#e7e2d8] bg-white text-[#101114]";
  const chip =
    "rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b6e76]";
  return (
    <div className="anim-rise flex gap-2.5">
      <div className="mt-0.5 shrink-0">
        <Orb size={30} pal={PERSONA_PAL[persona]}>
          {isSummary ? <FlagIcon size={13} /> : <PersonaIcon id={persona} size={15} />}
        </Orb>
      </div>
      <div
        className={`min-w-0 flex-1 rounded-3xl rounded-tl-lg border px-4 py-2.5 text-sm ${bubbleClass}`}
      >
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          {remark.kind === "greeting" && <span className={chip}>{t("开场")}</span>}
          {remark.kind === "reply" && <span className={chip}>{t("接话")}</span>}
          {isError && (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {t("出错了")}
            </span>
          )}
          {isProactive && (
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
              <SparkleIcon size={10} />
              {t("主动搭话")}
            </span>
          )}
          {isSummary && (
            <span className="rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
              {t("这场小结")}
            </span>
          )}
          {remark.intent === "ask" && (
            <span className="rounded-full border border-sky-300 bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
              {t("提问")}
            </span>
          )}
          {remark.intent === "hint" && (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {t("提示")}
            </span>
          )}
          {remark.score !== undefined && !isError && (
            <span className="mono rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {t("打分 {0}/10", remark.score)}
            </span>
          )}
          {remark.tags?.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[#f1ede5] px-2 py-0.5 text-[10px] text-[#6b6e76]"
            >
              #{tag}
            </span>
          ))}
        </div>
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
          {displayText}
        </p>
        {snapshotUrl && (
          <RemarkShot
            url={snapshotUrl}
            focus={(remark as { focus?: FocusBox }).focus}
            text={displayText}
            ringColor={PERSONA_RING[persona]}
          />
        )}
      </div>
    </div>
  );
}
