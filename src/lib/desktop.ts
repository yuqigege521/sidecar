// Desktop bridge exposed by electron/preload.cjs — null in a normal browser.

/** Normalized rectangle (0..1 of the screenshot) the agent is pointing at. */
export type FocusBox = { x: number; y: number; w: number; h: number };

export type DesktopDisplay = {
  id: string;
  label: string;
  primary: boolean;
  bounds: { x: number; y: number; width: number; height: number };
};

export type DesktopBridge = {
  isDesktop: true;
  /** Capture the primary screen now; resolves to a JPEG data URL or null. */
  capture: (displayId?: string) => Promise<string | null>;
  /** Select a physical screen and the overlay’s coordinate space. */
  setDisplay?: (displayId: string) => Promise<string | null>;
  getDisplays?: () => Promise<DesktopDisplay[]>;
  /** Subscribe to captures triggered by the global hotkey / tray menu. */
  onCapture: (callback: (dataUrl: string) => void) => () => void;
  /** Draw a temporary ring on the primary screen around a normalized box. */
  point?: (focus: FocusBox, text?: string, color?: string, displayId?: string) => void;
  /** Show the unread count in the tray tooltip (0 clears it). */
  setUnread?: (count: number) => void;
  /** Read-only OS locale tags used for first-run language selection. */
  getSystemLanguages?: () => readonly string[];
  /** Tell the shell the interface language ("zh" | "en"): tray + notifications follow. */
  setLang?: (lang: "zh" | "en") => void;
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
