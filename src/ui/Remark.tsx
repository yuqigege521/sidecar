// One line in the feed and the screenshot it may point at: focus ring,
// thumbnail/lightbox, chips (intent, score, tags) and the pointing overlay.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
 * A screenshot lightbox in the native top layer. Neither the animated chat
 * cards nor newly arriving screenshots can cover or clip it.
 */
export function ScreenshotDialog({
  url,
  focus,
  text,
  onClose,
}: {
  url: string;
  focus?: FocusBox;
  text: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pressedOutside = useRef(false);
  const supportsModal =
    typeof HTMLDialogElement !== "undefined" &&
    typeof HTMLDialogElement.prototype.showModal === "function";

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    if (supportsModal) {
      // showModal() already lifts the dialog above every card/stacking
      // context. Don't close it during effect cleanup: React StrictMode can
      // replay this effect and its queued close event would close the new one.
      if (!dialog.open) dialog.showModal();
    } else {
      // Legacy fallback: escape the card's stacking context and emulate the
      // top layer. One focusable control makes focus containment trivial.
      dialog.setAttribute("open", "");
      dialog.setAttribute("aria-modal", "true");
      closeRef.current?.focus();
    }
    return () => {
      // React removes the dialog from the document/top layer on unmount.
      previousFocus?.focus({ preventScroll: true });
    };
  }, [supportsModal]);

  const isOutside = (event: React.PointerEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return false;
    return event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom;
  };

  const dialog = (
    <dialog
      ref={ref}
      className="screenshot-dialog m-auto bg-transparent p-4 text-white"
      aria-label={t("屏幕截图放大")}
      data-screenshot-lightbox
      onClose={onClose}
      closedby="any"
      onPointerDown={(event) => {
        // `closedby=any` handles modern browsers; Safari closes with Esc.
        pressedOutside.current =
          ("closedBy" in HTMLDialogElement.prototype || !supportsModal) &&
          isOutside(event);
      }}
      onPointerUp={(event) => {
        if (pressedOutside.current && isOutside(event)) ref.current?.close();
        pressedOutside.current = false;
      }}
      onKeyDown={(event) => {
        if (!supportsModal && event.key === "Tab") {
          event.preventDefault();
          closeRef.current?.focus();
        }
      }}
    >
      <figure className="flex max-h-full max-w-full flex-col items-center gap-3">
        <div className="relative">
          <img
            src={url}
            alt={t("当时的屏幕（放大）")}
            className="max-h-[82vh] max-w-[92vw] rounded-2xl border border-white/20 object-contain shadow-2xl"
          />
          {focus && <FocusRing focus={focus} className="border-[5px]" />}
        </div>
        {focus && (
          <figcaption className="max-w-[92vw] rounded-full bg-black/65 px-4 py-1.5 text-center text-sm text-white">
            {text}
          </figcaption>
        )}
      </figure>
      <form
        method="dialog"
        onSubmit={(event) => {
          // Native form/dialog closes itself; emulate it on older browsers.
          event.preventDefault();
          ref.current?.close();
        }}
      >
        <button
          ref={closeRef}
          type="submit"
          autoFocus
          className="absolute right-5 top-5 grid h-9 w-9 place-items-center rounded-full bg-white/90 text-[#101114]"
          aria-label={t("关闭")}
        >
          <CloseIcon size={16} />
        </button>
      </form>
    </dialog>
  );
  if (supportsModal || typeof document === "undefined") return dialog;
  return createPortal(dialog, document.body);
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
  displayId,
}: {
  url: string;
  focus?: FocusBox;
  text: string;
  ringColor?: string;
  displayId?: string;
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
            onClick={() => desktop?.point?.(focus as FocusBox, text, ringColor, displayId)}
            className="rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:border-rose-400"
          >
            {t("在屏幕上指出来")}
          </button>
        )}
      </span>
      {zoom && (
        <ScreenshotDialog
          url={url}
          focus={focus}
          text={text}
          onClose={() => setZoom(false)}
        />
      )}
    </>
  );
}

export function RemarkCard({
  remark,
  snapshotUrl,
  snapshotDisplayId,
  persona,
}: {
  remark: Doc<"remarks"> & { snapshotUrl?: string | null };
  snapshotUrl?: string | null;
  snapshotDisplayId?: string;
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
    <div className="anim-rise flex gap-2.5" data-remark-kind={remark.kind}>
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
            displayId={snapshotDisplayId}
          />
        )}
      </div>
    </div>
  );
}
