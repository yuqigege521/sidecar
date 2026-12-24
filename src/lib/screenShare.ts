// The capture source is a hint from getDisplayMedia(), not the app story we
// choose to tell the model. Read it from the actual track so the UI can say
// whether the user shared the desktop, one window/application, or this tab.

export type DisplaySurface =
  | "monitor"
  | "window"
  | "browser"
  | "application"
  | "unknown";

export type CaptureTrackInfo = {
  surface: DisplaySurface;
  width: number;
  height: number;
};

export function readCaptureTrack(
  track: Pick<MediaStreamTrack, "getSettings">,
): CaptureTrackInfo {
  const settings = track.getSettings() as MediaTrackSettings & {
    displaySurface?: string;
  };
  const surface = settings.displaySurface;
  return {
    surface:
      surface === "monitor" ||
      surface === "window" ||
      surface === "browser" ||
      surface === "application"
        ? surface
        : "unknown",
    width: typeof settings.width === "number" ? settings.width : 0,
    height: typeof settings.height === "number" ? settings.height : 0,
  };
}

/** Options understood by current Chrome/Edge; other engines use our fallback. */
export function screenShareOptions(monitor: boolean): DisplayMediaStreamOptions {
  return {
    video: {
      frameRate: 2,
      ...(monitor ? { displaySurface: "monitor" } : {}),
    },
    audio: false,
    // Excluding the current tab avoids mispicking the app itself and prevents
    // a native “share this tab instead” control from silently switching modes.
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
    preferCurrentTab: false,
  } as DisplayMediaStreamOptions;
}

/** Retry only an unsupported constraint — never retry a user's permission denial. */
export function isCaptureOptionsUnsupported(error: unknown): boolean {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String(error.name)
      : "";
  return (
    error instanceof TypeError ||
    name === "TypeError" ||
    name === "OverconstrainedError" ||
    name === "NotSupportedError"
  );
}
