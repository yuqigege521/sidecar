// Screen sharing / capture panel: share a screen, cadence capture with
// change-triggered and stuck-recheck frames, pause, budget notice, desktop
// bridge capture.

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import {
  changeTriggered,
  frameSignature,
  isNearDuplicate,
  peekVideoSignature,
  stuckRecheckDue,
} from "../lib/frames";
import { dataUrlToBlob, getDesktopBridge, type DesktopBridge } from "../lib/desktop";
import { CADENCES } from "./personas";
import { errorMessage, uploadBlob } from "./common";

export function ScreenPanel({
  sessionId,
  live,
  onToast,
}: {
  sessionId: Id<"sessions">;
  live: boolean;
  onToast: (message: string) => void;
}) {
  const generateUploadUrl = useMutation(api.sidecar.generateUploadUrl);
  const look = useAction(api.sidecar.look);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [cadenceIndex, setCadenceIndex] = useState<number>(2);
  const [capturing, setCapturing] = useState(false);
  // Privacy switch: stop every capture (button, cadence, desktop hotkey).
  const [watchingPaused, setWatchingPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = watchingPaused;
  // Signature of the last frame that was sent: auto-cadence captures skip the
  // upload when the screen looks the same (nothing changed → nothing to see).
  const lastSigRef = useRef<string | null>(null);
  // When the current unchanged screen was first noticed (for the stuck re-check).
  const sameSinceRef = useRef<number | null>(null);
  const [skippedSame, setSkippedSame] = useState(false);
  // When the last frame was uploaded (change-triggered capture compares to it).
  const lastSentAtRef = useRef(0);
  // Hourly look budget brake: when the server says the budget is spent, pause
  // auto captures for a few minutes and say so in the panel.
  const budgetUntilRef = useRef(0);
  const [budgetHit, setBudgetHit] = useState(false);
  // Present when running inside the Electron shell (electron/preload.cjs).
  const [desktop] = useState<DesktopBridge | null>(() => getDesktopBridge());

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  /**
   * Upload a screenshot blob and ask the agent to look at it. `auto` marks
   * cadence captures: those skip the upload when the frame looks the same as
   * the last one that was sent (the button and the desktop hotkey always send).
   */
  /**
   * Upload a screenshot blob and ask the agent to look at it. `auto` marks
   * cadence captures: those skip the upload when the frame looks the same as
   * the last one that was sent (the button and the desktop hotkey always
   * send). `note` carries "changed" for change-triggered captures.
   */
  const sendScreenshot = async (
    getBlob: () => Promise<Blob>,
    auto = false,
    noteArg?: string,
  ) => {
    if (busyRef.current || !live || pausedRef.current) return;
    // Budget brake: don't even grab/upload while the hour's looks are spent.
    if (auto && Date.now() < budgetUntilRef.current) return;
    busyRef.current = true;
    setCapturing(true);
    try {
      const blob = await getBlob();
      const sig = await frameSignature(blob);
      let note: string | undefined = noteArg;
      if (
        auto &&
        sig &&
        lastSigRef.current &&
        isNearDuplicate(sig, lastSigRef.current)
      ) {
        const now = Date.now();
        if (sameSinceRef.current === null) sameSinceRef.current = now;
        if (!stuckRecheckDue(sameSinceRef.current, now)) {
          setSkippedSame(true);
          return;
        }
        // The screen hasn't changed for two minutes: the user may be stuck.
        // Look once more anyway and let the model decide on a hint or a skip.
        note = "same-screen-2m";
        sameSinceRef.current = null;
      } else {
        sameSinceRef.current = null;
      }
      if (sig) lastSigRef.current = sig;
      setSkippedSame(false);
      const storageId = await uploadBlob(generateUploadUrl, blob);
      lastSentAtRef.current = Date.now();
      const res = await look({
        sessionId,
        storageId,
        ...(note ? { note } : {}),
      });
      if (res && res.overBudget) {
        budgetUntilRef.current = Date.now() + 5 * 60_000;
        setBudgetHit(true);
        onToast(t("这个小时看屏次数到上限了，先歇一会儿"));
      } else if (budgetHit) {
        setBudgetHit(false);
      }
    } catch (error) {
      onToast(t("抓屏失败：{0}", errorMessage(error)));
    } finally {
      busyRef.current = false;
      setCapturing(false);
    }
  };

  const captureFrame = async (auto = false, note?: string) => {
    if (busyRef.current || !live) return;
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) {
      onToast(t("先选择要分享的屏幕 / 标签页"));
      return;
    }
    await sendScreenshot(async () => {
      // 1024 wide is plenty for the vision model and a third lighter than 1280.
      const maxWidth = 1024;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas unavailable");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.72),
      );
      if (!blob) throw new Error(t("抓帧失败"));
      return blob;
    }, auto, note);
  };

  /** Electron: grab the primary screen via the main process (no picker). */
  const captureDesktop = async (auto = false, note?: string) => {
    if (!desktop) return;
    await sendScreenshot(async () => {
      const dataUrl = await desktop.capture();
      if (!dataUrl) throw new Error(t("没有拿到屏幕画面"));
      return await dataUrlToBlob(dataUrl);
    }, auto, note);
  };

  /** What the 「让它看一眼」 button and the auto cadence do in this shell. */
  const captureNow = (auto = false, note?: string) =>
    desktop ? captureDesktop(auto, note) : captureFrame(auto, note);

  const captureRef = useRef(captureNow);
  captureRef.current = captureNow;

  // Global hotkey / tray captures pushed from the Electron main process.
  useEffect(() => {
    if (!desktop || !live) return;
    return desktop.onCapture((dataUrl) => {
      if (pausedRef.current) return;
      void sendScreenshot(() => dataUrlToBlob(dataUrl));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, live]);

  const cadenceSeconds = CADENCES[cadenceIndex].seconds;
  useEffect(() => {
    // In the desktop shell capture works without sharing anything first.
    if (!live || cadenceSeconds === 0 || watchingPaused) return;
    if (!desktop && !sharing) return;
    const timer = setInterval(() => {
      void captureRef.current(true);
    }, cadenceSeconds * 1000);
    return () => clearInterval(timer);
  }, [desktop, sharing, live, cadenceSeconds, watchingPaused]);

  // Change-triggered capture (browser share): peek at the video every two
  // seconds and, when the screen changed noticeably, look right away instead
  // of waiting for the cadence tick. Quiet screens are never sent twice, so
  // this skips the "continuous viewing" cost while still noticing events.
  useEffect(() => {
    if (!live || cadenceSeconds === 0 || watchingPaused || !sharing) return;
    const timer = setInterval(() => {
      if (busyRef.current || pausedRef.current) return;
      if (Date.now() < budgetUntilRef.current) return;
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) return;
      const sig = peekVideoSignature(video);
      if (
        changeTriggered(
          lastSigRef.current,
          sig,
          Date.now() - lastSentAtRef.current,
        )
      ) {
        void captureRef.current(true, "changed");
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [sharing, live, cadenceSeconds, watchingPaused]);

  const startShare = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast(t("这个浏览器不支持屏幕共享，换 Chrome / Edge 试试"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 2 },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setSharing(true);
      lastSigRef.current = null;
      sameSinceRef.current = null;
      lastSentAtRef.current = 0;
      budgetUntilRef.current = 0;
      setBudgetHit(false);
      // Grab the first frame soon after sharing starts so the model has a
      // current screenshot even if the user never presses the button.
      setTimeout(() => void captureRef.current(false), 900);
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setSharing(false);
      });
    } catch (error) {
      onToast(t("没有拿到屏幕：{0}", errorMessage(error)));
    }
  };

  const stopShare = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    lastSigRef.current = null;
    sameSinceRef.current = null;
    lastSentAtRef.current = 0;
    setSharing(false);
  };

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold tracking-tight text-[#101114]">
            {t("屏幕感知")}
          </h2>
          <p className="mt-0.5 text-xs text-[#7c8088]">
            {desktop
              ? t("桌面版：直接抓主屏，无需选屏；全局热键 Ctrl+Shift+Space")
              : t("共享后每几秒自动抓拍，让它知道你在看什么")}
          </p>
        </div>
        {desktop ? (
          <span className="shrink-0 whitespace-nowrap rounded-full border border-[#c7d2fe] bg-indigo-50 px-2.5 py-1 text-[10px] font-semibold text-indigo-700">
            {t("桌面模式")}
          </span>
        ) : sharing ? (
          <button
            onClick={stopShare}
            className="btn-line shrink-0 whitespace-nowrap px-3.5 py-1.5 text-xs"
          >
            {t("停止共享")}
          </button>
        ) : (
          <button
            onClick={startShare}
            disabled={!live}
            className="btn-dark shrink-0 whitespace-nowrap px-4 py-2 text-xs"
          >
            {t("选择屏幕")}
          </button>
        )}
      </div>
      <div className="relative mt-4 aspect-video w-full overflow-hidden rounded-2xl border border-[#e3ddd2] bg-[#faf8f4]">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className={`h-full w-full object-contain ${sharing ? "" : "hidden"}`}
        />
        {sharing && !watchingPaused && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-[#101114]/85 px-2.5 py-1 text-[10px] font-semibold text-white">
            <span className="anim-breathe h-1.5 w-1.5 rounded-full bg-rose-400" />
            {t("共享中")}
          </span>
        )}
        {watchingPaused && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-[#101114]/85 px-2.5 py-1 text-[10px] font-semibold text-white">
            {t("已暂停看屏")}
          </span>
        )}
        {!sharing && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="flex items-end gap-1" aria-hidden="true">
              <span className="h-3 w-3 rounded-full bg-[#e9e3d8]" />
              <span className="h-6 w-6 rounded-full bg-[#ded7c9]" />
              <span className="h-9 w-9 rounded-full bg-[#d2cabb]" />
            </div>
            <p className="mt-1 text-sm font-medium text-[#4b4f57]">
              {desktop ? t("桌面版已就绪") : t("还没有共享屏幕")}
            </p>
            <p className="max-w-xs text-[11px] leading-relaxed text-[#8a867c]">
              {desktop
                ? t("点「让它看一眼」，或按 Ctrl+Shift+Space（托盘菜单也行）— 会直接抓主屏发给搭子")
                : t("点右上角「选择屏幕」，选整个屏幕、某个窗口或标签页；共享后会立刻抓第一帧")}
            </p>
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => void captureNow()}
          disabled={!live || capturing || watchingPaused}
          className="btn-dark px-4 py-2 text-sm"
        >
          {capturing ? t("它正在看…") : t("让它看一眼")}
        </button>
        <div
          className="flex items-center gap-1 rounded-full border border-[#e3ddd2] bg-white/70 p-1 text-[11px]"
          role="group"
          aria-label={t("自动抓拍频率")}
        >
          <span className="px-2 text-[#8a867c]">{t("自动")}</span>
          {CADENCES.map((cadence, index) => (
            <button
              key={cadence.label}
              onClick={() => setCadenceIndex(index)}
              disabled={!live}
              aria-pressed={cadenceIndex === index}
              className={`rounded-full px-2.5 py-1 font-medium transition ${
                cadenceIndex === index
                  ? "bg-[#101114] text-white"
                  : "text-[#6b6e76] hover:text-[#101114]"
              }`}
            >
              {cadence.seconds === 0 ? t("静默") : `${cadence.seconds}s`}
            </button>
          ))}
        </div>
        {budgetHit && (
          <span className="text-[11px] font-medium text-[#b45309]" aria-live="polite">
            {t("这个小时看屏额度用完了，先歇一会儿")}
          </span>
        )}
        {skippedSame && !capturing && (
          <span className="text-[11px] text-[#9a958a]" aria-live="polite">
            {t("画面没变，这次跳过")}
          </span>
        )}
        <button
          type="button"
          onClick={() => setWatchingPaused((paused) => !paused)}
          disabled={!live}
          aria-pressed={watchingPaused}
          className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-medium transition disabled:opacity-40 ${
            watchingPaused
              ? "border-[#101114] bg-[#101114] text-white"
              : "border-[#e3ddd2] bg-white text-[#4b4f57] hover:border-[#101114]"
          }`}
        >
          {watchingPaused ? t("继续看屏") : t("暂停看屏")}
        </button>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-[#9a958a]">
        {t("截图只存在你自己的 Convex 部署里，24 小时后自动删除，也可以随时暂停或清空；")}
        {" "}
        {desktop
          ? t("桌面版抓的是主屏，不会弹选择框。")
          : t("共享时浏览器顶部会显示提示。")}
      </p>
    </section>
  );
}

/* ---------- talk panel (push-to-talk + typing) ---------- */
