// Small shared helpers that are not React components themselves.
import { useEffect, useState } from "react";
import { type Id } from "../../convex/_generated/dataModel";
import { localizeServerError, t } from "../lib/i18n";
import { getDesktopBridge } from "../lib/desktop";

export function errorMessage(error: unknown): string {
  return localizeServerError(error instanceof Error ? error.message : String(error));
}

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

const BASE_TITLE = t("Close friend — 看得见你屏幕的语音搭子");
if (typeof document !== "undefined") document.title = BASE_TITLE;
let unreadCount = 0;

export function notifyBackground(text: string) {
  if (typeof document === "undefined" || !document.hidden) return;
  unreadCount += 1;
  document.title = t("（{0}）Close friend", unreadCount);
  getDesktopBridge()?.setUnread?.(unreadCount);
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(t("Close friend"), { body: text.slice(0, 120), tag: "sidecar" });
    }
  } catch {
    // Some browsers do not offer notifications.
  }
}

export function ensureNotifyPermission() {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission();
    }
  } catch {
    // Some browsers do not offer notifications.
  }
}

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
  const data = (await response.json()) as { storageId: Id<"_storage"> };
  return data.storageId;
}
