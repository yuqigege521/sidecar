// Screen sharing / capture panel: permission-gated source sharing,
// a bounded local frame cache, and explicit or admitted on-demand uploads.

import { useCallback, useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import {
  changeTriggered,
  frameSignature,
  isNearDuplicate,
  peekVideoSignature,
} from "../lib/frames";
import {
  frameContentKey,
  frameCacheFor,
  readFreshFramePair,
  registerFrameSource,
  unregisterFrameSource,
  type FrameSample,
} from "../lib/frameBuffer";
import { dataUrlToBlob, getDesktopBridge, type DesktopBridge, type DesktopDisplay } from "../lib/desktop";
import {
  isCaptureOptionsUnsupported,
  readCaptureTrack,
  screenShareOptions,
  type CaptureTrackInfo,
} from "../lib/screenShare";
import { CADENCES } from "./personas";
import { errorMessage } from "./commonUtils";
import { uploadFramePair } from "./frameUpload";

export function ScreenPanel({
  sessionId,
  autoEnabled, live,
  onToast,
}: {
  sessionId: Id<"sessions">;
  autoEnabled: boolean;
  live: boolean;
  onToast: (message: string) => void;
}) {
  const generateUploadUrl = useMutation(api.sidecar.generateUploadUrl);
  const look = useAction(api.sidecar.look);
  const prepareLook = useAction(api.sidecar.prepareLook);
  const discardUploads = useMutation(api.sidecar.discardUploads);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const samplingRef = useRef(false);
  const frameCache = useRef(frameCacheFor(sessionId));
  const [sharing, setSharing] = useState(false);
  const [sourceInfo, setSourceInfo] = useState<CaptureTrackInfo>({
    surface: "unknown",
    width: 0,
    height: 0,
  });
  const [cadenceIndex, setCadenceIndex] = useState<number>(2);
  const [capturing, setCapturing] = useState(false);
  // Privacy switch: stop every capture (button, cadence, desktop hotkey).
  const [watchingPaused, setWatchingPaused] = useState(false);
  const pausedRef = useRef(false);
  const autoEnabledRef = useRef(autoEnabled);
  useEffect(() => {
    autoEnabledRef.current = autoEnabled;
  }, [autoEnabled]);
  useEffect(() => {
    pausedRef.current = watchingPaused;
    if (watchingPaused) frameCache.current.clear();
  }, [watchingPaused]);
  // Signature of the last frame that was sent: auto-cadence captures skip the
  // upload when the screen looks the same (nothing changed → nothing to see).
  const lastSigRef = useRef<string | null>(null);
  // When the current unchanged screen was first noticed (for the stuck re-check).
  const [skippedSame, setSkippedSame] = useState(false);
  // When the last frame was uploaded (change-triggered capture compares to it).
  const lastSentAtRef = useRef(0);
  // Hourly look budget brake: when the server says the budget is spent, pause
  // auto captures for a few minutes and say so in the panel.
  const budgetUntilRef = useRef(0);
  const [budgetHit, setBudgetHit] = useState(false);
  // Present when running inside the Electron shell (electron/preload.cjs).
  const [desktop] = useState<DesktopBridge | null>(() => getDesktopBridge());
  const [displays, setDisplays] = useState<DesktopDisplay[]>([]);
  const [displayId, setDisplayId] = useState<string | null>(null);
  const [changingDisplay, setChangingDisplay] = useState(false);
  useEffect(() => {
    if (!desktop?.getDisplays) return;
    let active = true;
    void desktop.getDisplays().then((items) => {
      if (!active) return;
      setDisplays(items);
      setDisplayId((current) => current ?? items.find((item) => item.primary)?.id ?? items[0]?.id ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [desktop]);

  const selectDisplay = async (id: string) => {
    if (!desktop?.setDisplay) return;
    setChangingDisplay(true);
    try {
      const accepted = await desktop.setDisplay(id);
      if (accepted) setDisplayId(accepted);
      else onToast(t("这个屏幕当前不可用，请选择另一台"));
    } finally {
      setChangingDisplay(false);
    }
  };

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const sourceLabel = {
    monitor: t("整个屏幕"),
    window: t("某个窗口"),
    browser: t("浏览器标签页"),
    application: t("某个应用"),
    unknown: t("由你选择的范围"),
  }[sourceInfo.surface];

  const getSourceId = useCallback(() => desktop ? `desktop:${displayId ?? "primary"}`
    : `browser:${streamRef.current?.id ?? "inactive"}`, [desktop, displayId]);
  const readSource = async (): Promise<FrameSample> => {
    const sourceId = getSourceId();
    let blob: Blob;
    if (desktop) {
      const dataUrl = await desktop.capture(displayId ?? undefined);
      if (!dataUrl) throw new Error(t("没有拿到屏幕画面"));
      blob = await dataUrlToBlob(dataUrl);
    } else {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) throw new Error(t("先选择要分享的屏幕 / 标签页"));
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1024 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas unavailable");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const result = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
      if (!result) throw new Error(t("抓帧失败"));
      blob = result;
    }
    return { blob, capturedAt: Date.now(), sourceId, signature: await frameSignature(blob), exactKey: await frameContentKey(blob) };
  };
  const readSourceRef = useRef(readSource);
  const onToastRef = useRef(onToast);
  const sendScreenshotRef = useRef<((auto: boolean, note?: string, sample?: FrameSample) => Promise<void>) | null>(null);
  useEffect(() => { onToastRef.current = onToast; });
  useEffect(() => { readSourceRef.current = readSource; });
  useEffect(() => {
    frameCache.current = frameCacheFor(sessionId);
    if (!live || watchingPaused) {
      unregisterFrameSource(sessionId);
      return;
    }
    registerFrameSource(sessionId, () => readSourceRef.current(), getSourceId());
    return () => unregisterFrameSource(sessionId);
  }, [desktop, getSourceId, sessionId, watchingPaused, live]);

  const sendScreenshot = async (auto = false, note?: string, forcedSample?: FrameSample) => {
    if (busyRef.current || !live || pausedRef.current) return;
    if (auto && (!autoEnabledRef.current || Date.now() < budgetUntilRef.current)) return;
    const cached = frameCache.current.pair().current;
    if (auto && cached?.signature && lastSigRef.current
      && isNearDuplicate(cached.signature, lastSigRef.current)) {
      setSkippedSame(true);
      return;
    }
    busyRef.current = true;
    setCapturing(true);
    let committed = false;
    let storageId: Id<"_storage"> | null = null;
    try {
      let reservationAt: number | undefined;
      if (auto) {
        const permission = await prepareLook({ sessionId });
        if (!permission.allowed) {
          if (permission.overBudget) {
            budgetUntilRef.current = Date.now() + 5 * 60_000;
            setBudgetHit(true);
            onToast(t("这个小时看屏次数到上限了，先歇一会儿"));
          }
          return;
        }
        reservationAt = permission.reservationAt;
      }
      if (pausedRef.current || !live) return;
      if (forcedSample) frameCache.current.add(forcedSample);
      const pair = await readFreshFramePair(frameCache.current, getSourceId(), () => readSourceRef.current());
      if (!pair.current || pausedRef.current || !live) return;
      const sig = pair.current.signature;
      if (auto && sig && lastSigRef.current && isNearDuplicate(sig, lastSigRef.current)) {
        setSkippedSame(true);
        return;
      }
      const discard = async (ids: Id<"_storage">[]): Promise<void> => { await discardUploads({ sessionId, storageIds: ids }); };
      const uploaded = await uploadFramePair(pair, generateUploadUrl, discard);
      storageId = uploaded.storageId;
      const res = await look({
        sessionId,
        ...uploaded,
        ...(note ? { note } : {}),
        ...(displayId ? { displayId } : {}),
        ...(reservationAt !== undefined ? { reservationAt } : {}),
        auto,
      });
      if (res.snapshotId) {
        committed = true;
        if (sig) lastSigRef.current = sig;
        lastSentAtRef.current = Date.now();
        setSkippedSame(false);
      }
      if (res.overBudget) {
        budgetUntilRef.current = Date.now() + 5 * 60_000;
        setBudgetHit(true);
        onToast(t("这个小时看屏次数到上限了，先歇一会儿"));
      } else if (budgetHit) setBudgetHit(false);
    } catch (error) {
      if (!committed && storageId) {
        await discardUploads({ sessionId, storageIds: [storageId] }).catch(() => undefined);
      }
      onToast(t("抓屏失败：{0}", errorMessage(error)));
    } finally {
      busyRef.current = false;
      setCapturing(false);
    }
  };
  useEffect(() => { sendScreenshotRef.current = sendScreenshot; });

  const captureNow = (auto = false, note?: string) => {
    if (!desktop && (!videoRef.current || videoRef.current.videoWidth === 0)) {
      onToast(t("先选择要分享的屏幕 / 标签页"));
      return Promise.resolve();
    }
    return sendScreenshot(auto, note);
  };

  const captureRef = useRef(captureNow);
  useEffect(() => {
    // Keep timer callbacks fresh without reset/replacing the timers themselves.
    captureRef.current = captureNow;
  });

  // Global hotkey / tray captures pushed from the Electron main process.
  useEffect(() => {
    if (!desktop || !live) return;
    return desktop.onCapture((dataUrl) => {
      if (pausedRef.current) return;
      void (async () => {
        const blob = await dataUrlToBlob(dataUrl);
        void sendScreenshotRef.current?.(false, undefined, {
          blob,
          capturedAt: Date.now(),
          sourceId: `desktop:${displayId ?? "primary"}`,
          signature: await frameSignature(blob),
          exactKey: await frameContentKey(blob),
        });
      })().catch((error: unknown) => onToastRef.current(t("抓屏失败：{0}", errorMessage(error))));
    });
  }, [desktop, live, displayId]);

  const cadenceSeconds = CADENCES[cadenceIndex].seconds;
  useEffect(() => {
    // In the desktop shell capture works without sharing anything first.
    if (!live || cadenceSeconds === 0 || watchingPaused || !autoEnabled) return;
    if (!desktop && !sharing) return;
    const timer = setInterval(() => {
      void captureRef.current(true);
    }, cadenceSeconds * 1000);
    return () => clearInterval(timer);
  }, [desktop, sharing, live, cadenceSeconds, watchingPaused, autoEnabled]);

  // Change-triggered capture (browser share): peek at the video every two
  // seconds and, when the screen changed noticeably, look right away instead
  // of waiting for the cadence tick. Quiet screens are never sent twice, so
  // this skips the "continuous viewing" cost while still noticing events.
  useEffect(() => {
    if (!live || cadenceSeconds === 0 || watchingPaused || !sharing) return;
    const timer = setInterval(() => {
      if (busyRef.current || pausedRef.current || !autoEnabledRef.current) return;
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
  }, [sharing, live, cadenceSeconds, watchingPaused, autoEnabled]);

  // A local JPEG cache: local-only, bounded, and independent from automatic speech.
  useEffect(() => {
    if (!live || !sharing || watchingPaused || desktop) return;
    const timer = setInterval(() => {
      if (samplingRef.current || busyRef.current || pausedRef.current) return;
      samplingRef.current = true;
      void (async () => {
        try {
          if (!pausedRef.current) frameCache.current.add(await readSourceRef.current());
        } catch (error) {
          // Local buffering is optional, but its failure must not be invisible in development.
          if (import.meta.env.DEV) console.debug("local-frame-buffer", error instanceof Error ? error.message : "frame capture failed");
        }
        finally { samplingRef.current = false; }
      })();
    }, 500);
    return () => clearInterval(timer);
  }, [sharing, live, watchingPaused, desktop]);

  const startShare = async (monitor: boolean) => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast(t("这个浏览器不支持屏幕共享，换 Chrome / Edge 试试"));
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia(
          screenShareOptions(monitor),
        );
      } catch (error) {
        // Older browsers can use the conventional picker, but a denied
        // permission prompt must never be reopened as a second attempt.
        if (!isCaptureOptionsUnsupported(error)) throw error;
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: 2 },
          audio: false,
        });
        onToast(t("这个浏览器不支持限定整屏，请在系统选择器中确认选的是「整个屏幕」"));
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setSharing(true);
      frameCache.current.clear();
      lastSigRef.current = null;
      lastSentAtRef.current = 0;
      budgetUntilRef.current = 0;
      setBudgetHit(false);
      // The first frame is merely a candidate. It must pass the same local filters and server permission.
      setTimeout(() => { if (live && !pausedRef.current) void captureRef.current(true); }, 900);
      const track = stream.getVideoTracks()[0];
      if (track) setSourceInfo(readCaptureTrack(track));
      track?.addEventListener("ended", () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        frameCache.current.clear();
        setSharing(false);
      });
    } catch (error) {
      onToast(t("没有拿到屏幕：{0}", errorMessage(error)));
    }
  };

  const stopShare = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    frameCache.current.clear();
    if (videoRef.current) videoRef.current.srcObject = null;
    lastSigRef.current = null;
    lastSentAtRef.current = 0;
    setSourceInfo({ surface: "unknown", width: 0, height: 0 });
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
              ? t("桌面版：选择要看的显示器，Ctrl+Shift+Space 抓取")
              : t("画面只在本机保留最近两帧，需要看时才上传")}
          </p>
        </div>
        {desktop ? (
          displays.length > 0 ? (
            <select
              value={displayId ?? displays[0].id}
              disabled={changingDisplay}
              onChange={(event) => void selectDisplay(event.target.value)}
              aria-label={t("选择显示器")}
              title={t("选择显示器")}
              className="shrink-0 max-w-40 cursor-pointer rounded-full border border-[#c7d2fe] bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 focus:outline-none"
            >
              {displays.map((display) => (
                <option key={display.id} value={display.id}>
                  {display.primary ? t("{0}（主屏）", display.label) : display.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="shrink-0 whitespace-nowrap rounded-full border border-[#c7d2fe] bg-indigo-50 px-2.5 py-1 text-[10px] font-semibold text-indigo-700">
              {t("桌面模式")}
            </span>
          )
        ) : sharing ? (
          <button
            onClick={stopShare}
            className="btn-line shrink-0 whitespace-nowrap px-3.5 py-1.5 text-xs"
          >
            {t("停止共享")}
          </button>
        ) : (
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => void startShare(true)}
              disabled={!live}
              className="btn-dark whitespace-nowrap px-4 py-2 text-xs"
            >
              {t("共享整个屏幕")}
            </button>
            <button
              type="button"
              onClick={() => void startShare(false)}
              disabled={!live}
              className="btn-line whitespace-nowrap px-3 py-1.5 text-xs"
              title={t("只想让它看某一个应用时选这个")}
            >
              {t("选择窗口")}
            </button>
          </div>
        )}
      </div>
      <div className="relative mt-4 aspect-video w-full overflow-hidden rounded-2xl border border-[#e3ddd2] bg-[#faf8f4]">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          onLoadedMetadata={(event) => {
            // Read the platform event before scheduling the state updater.
            // React may clear currentTarget before the updater is evaluated.
            const width = event.currentTarget.videoWidth;
            const height = event.currentTarget.videoHeight;
            setSourceInfo((current) => ({ ...current, width, height }));
          }}
          className={`h-full w-full object-contain ${sharing ? "" : "hidden"}`}
        />
        {sharing && (
          <span className="mono absolute bottom-2 right-2 max-w-[95%] rounded-full bg-[#101114]/85 px-2.5 py-1 text-[10px] text-white">
            {sourceLabel}
            {sourceInfo.width > 0 && sourceInfo.height > 0
              ? ` · ${sourceInfo.width}×${sourceInfo.height}`
              : ""}
          </span>
        )}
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
                ? t("点「让它看一眼」，或按 Ctrl+Shift+Space（托盘菜单也行）— 会抓当前选中的屏幕发给搭子")
                : t("优先选「共享整个屏幕」；只想看一个应用时再选「选择窗口」。共享后会立刻抓第一帧")}
            </p>
          </div>
        )}
      </div>
      {sharing && !desktop && (
        <p
          className={`mt-2 text-[11px] leading-relaxed ${
            sourceInfo.surface === "monitor" ? "text-[#7c8088]" : "text-[#b45309]"
          }`}
        >
          {sourceInfo.surface === "monitor"
            ? t("整屏包含所有可见窗口，也包括这个网页；切到游戏后它才会看到游戏，被挡住的画面读不到。")
            : sourceInfo.surface === "unknown"
              ? t("浏览器没有报告实际范围；如果想看全部桌面，请确认系统选择器里选的是「整个屏幕」。")
              : t("当前共享的是「{0}」，看不到其它程序；想让它看桌面，请停止后选「共享整个屏幕」。", sourceLabel)}
        </p>
      )}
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
        {t("只有真的需要看的截图才会上传；已上传的截图 24 小时后自动删除，也可以随时暂停或清空。")}
        {" "}
        {desktop
          ? t("抓取当前选中的屏幕，不会弹选择框。")
          : t("共享时浏览器顶部会显示提示。")}
      </p>
    </section>
  );
}

/* ---------- talk panel (push-to-talk + typing) ---------- */
