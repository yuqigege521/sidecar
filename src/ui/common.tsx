// Small shared pieces: helpers (error formatting, media query, clock,
// notifications, upload) and the hand-drawn icon/orb set the whole UI reuses.

import { useEffect, useState } from "react";
import { type Id } from "../../convex/_generated/dataModel";
import { localizeServerError, t } from "../lib/i18n";
import { getDesktopBridge } from "../lib/desktop";
import { type PersonaId } from "./personas";

export function errorMessage(error: unknown): string {
  return localizeServerError(
    error instanceof Error ? error.message : String(error),
  );
}

/** True on narrow (phone) viewports: orb rows shrink so nothing overflows. */
export function useIsNarrow(breakpoint = 640): boolean {
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window === "undefined" ? false : window.innerWidth < breakpoint,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpoint]);
  return narrow;
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function Elapsed({ since, until }: { since: number; until?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until !== undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const end = until ?? now;
  return (
    <span className="mono rounded-full border border-[#e3ddd2] bg-white/70 px-2.5 py-1 text-[13px] text-[#4b4f57]">
      {formatClock((end - since) / 1000)}
    </span>
  );
}

const BASE_TITLE = t("Sidecar 旁白 — 看得见你屏幕的语音搭子");
// index.html carries the Chinese title; in English mode replace it right away.
if (typeof document !== "undefined") document.title = BASE_TITLE;

let unreadCount = 0;

/** Background tab: bump the tab title and (if allowed) show a system notification. */
export function notifyBackground(text: string) {
  if (typeof document === "undefined" || !document.hidden) return;
  unreadCount += 1;
  document.title = t("（{0}）Sidecar 旁白", unreadCount);
  getDesktopBridge()?.setUnread?.(unreadCount);
  try {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      new Notification(t("Sidecar 旁白"), {
        body: text.slice(0, 120),
        tag: "sidecar",
      });
    }
  } catch {
    // notifications unavailable
  }
}

/** Ask the browser for notification permission (needs a user gesture). */
export function ensureNotifyPermission() {
  try {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission();
    }
  } catch {
    // notifications unavailable
  }
}

/** Coming back to the tab clears the unread marker in the title. */
export function clearUnread() {
  unreadCount = 0;
  if (typeof document !== "undefined") document.title = BASE_TITLE;
  getDesktopBridge()?.setUnread?.(0);
}

export async function uploadBlob(
  generateUploadUrl: () => Promise<string>,
  blob: Blob,
): Promise<Id<"_storage">> {
  const url = await generateUploadUrl();
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  if (!response.ok) throw new Error(t("上传失败 ({0})", response.status));
  const { storageId } = (await response.json()) as {
    storageId: Id<"_storage">;
  };
  return storageId;
}

/* ---------- primitive visuals ---------- */

export function Orb({
  size,
  pal = "pal-friend",
  className = "",
  children,
}: {
  size: number;
  pal?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`orb ${pal} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden={children ? undefined : true}
    >
      {children}
    </div>
  );
}

export function MicIcon({ size = 26, color = "#101114" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill={color} />
      <path
        d="M5 11a7 7 0 0 0 14 0"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M12 18v3" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const stroke = {
  fill: "none",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** One hand-drawn glyph per persona, kept in the same 24px stroke style. */
export function PersonaIcon({
  id,
  size = 20,
  color = "#101114",
}: {
  id: PersonaId;
  size?: number;
  color?: string;
}) {
  const base = { viewBox: "0 0 24 24", width: size, height: size, "aria-hidden": true };
  if (id === "friend") {
    return (
      <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
        <circle cx="8.2" cy="8.6" r="3.1" />
        <path d="M2.8 19.6c0-3 2.3-5.2 5.4-5.2s5.4 2.2 5.4 5.2" />
        <circle cx="16.6" cy="9.8" r="2.5" />
        <path d="M15.5 14.7c2.6 0 4.6 2 4.6 4.7" />
      </svg>
    );
  }
  if (id === "roast") {
    return (
      <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
        <circle cx="12" cy="12" r="8.6" />
        <path d="M7.3 9.3l2.7-1" />
        <circle cx="9.3" cy="11.4" r="0.85" fill={color} stroke="none" />
        <circle cx="14.7" cy="11.1" r="0.85" fill={color} stroke="none" />
        <path d="M8 15.2c2.7 1.7 5.8 1.4 7.9-1" />
      </svg>
    );
  }
  if (id === "commentator") {
    return (
      <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
        <rect x="9.6" y="3.2" width="4.8" height="8.6" rx="2.4" />
        <path d="M6.6 10.8a5.4 5.4 0 0 0 10.8 0" />
        <path d="M12 16.2v3.4" />
        <path d="M8.8 19.6h6.4" />
        <path d="M3.2 8.4a3 3 0 0 0 0 4.4" />
        <path d="M20.8 8.4a3 3 0 0 1 0 4.4" />
      </svg>
    );
  }
  return (
    <svg {...base} {...stroke} stroke={color} strokeWidth={1.8}>
      <rect x="5" y="5" width="14" height="15.6" rx="2.4" />
      <rect x="9" y="3" width="6" height="3.6" rx="1.5" fill="#ffffff" />
      <path d="M8.8 12.8l2.3 2.3 4.3-4.6" />
    </svg>
  );
}

export function FlagIcon({ size = 14, color = "#101114" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke={color} strokeWidth={1.9} aria-hidden="true">
      <path d="M6 21V4" />
      <path d="M6 5h11.6l-2.6 3.6 2.6 3.6H6" />
    </svg>
  );
}

export function SparkleIcon({ size = 12, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={color} aria-hidden="true">
      <path d="M10.6 3.2l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8z" />
      <path d="M18.4 14.2l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" />
    </svg>
  );
}

export function MemoryIcon({ size = 15, color = "#101114" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke={color} strokeWidth={1.7} aria-hidden="true">
      <rect x="7" y="7" width="10" height="10" rx="2.4" />
      <rect x="10.4" y="10.4" width="3.2" height="3.2" rx="0.8" />
      <path d="M10 3.6V7M14 3.6V7M10 17v3.4M14 17v3.4M3.6 10H7M3.6 14H7M17 10h3.4M17 14h3.4" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function CloseIcon({ size = 13 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <span
      className="orb pal-friend inline-block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

export function Equalizer({ live }: { live: boolean }) {
  return (
    <div className={`eq ${live ? "is-live" : ""}`} aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => (
        <span key={index} style={{ animationDelay: `${index * 0.12}s` }} />
      ))}
    </div>
  );
}

/** The hero row of glowing orbs (like the voice AI landing pages).
 *  On narrow screens the outer pair is dropped and the rest shrinks. */
export function OrbHero({ centerPal = "pal-friend", active }: { centerPal?: string; active?: boolean }) {
  const narrow = useIsNarrow();
  const sizes = narrow ? [56, 104, 60] : [64, 112, 176, 96, 56];
  const centerIndex = narrow ? 1 : 2;
  return (
    <div className="orb-grid gap-3 sm:gap-7" aria-hidden="true">
      {sizes.map((size, index) => {
        const isCenter = index === centerIndex;
        const isSide = !isCenter && Math.abs(index - centerIndex) === 1;
        return (
          <div key={index} className={isCenter ? "relative" : ""}>
            {isCenter && active && (
              <span className="orb-ring anim-ring absolute inset-0" />
            )}
            <Orb
              size={size}
              pal={isCenter ? centerPal : isSide ? "pal-friend" : "pal-commentator"}
              className={
                isCenter
                  ? "anim-orb"
                  : isSide
                    ? "opacity-95"
                    : "opacity-70 blur-[1px]"
              }
            >
              {isCenter ? (
                <span className="grid h-[38%] w-[38%] place-items-center rounded-full bg-white shadow-[0_8px_20px_-6px_rgba(16,17,20,.35)]">
                  <MicIcon size={Math.round(size * 0.19)} />
                </span>
              ) : null}
            </Orb>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- screen panel ---------- */
