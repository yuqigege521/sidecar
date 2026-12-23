// Desktop bridge exposed by electron/preload.cjs — null in a normal browser.

export type DesktopBridge = {
  isDesktop: true;
  /** Capture the primary screen now; resolves to a JPEG data URL or null. */
  capture: () => Promise<string | null>;
  /** Subscribe to captures triggered by the global hotkey / tray menu. */
  onCapture: (callback: (dataUrl: string) => void) => () => void;
};

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { sidecarDesktop?: DesktopBridge })
    .sidecarDesktop;
  return bridge && bridge.isDesktop === true ? bridge : null;
}

/** Convert a data: URL (e.g. from Electron's capture) into a Blob for upload. */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return await response.blob();
}
