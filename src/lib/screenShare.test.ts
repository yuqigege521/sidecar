import { describe, expect, it } from "vitest";
import {
  isCaptureOptionsUnsupported,
  readCaptureTrack,
  screenShareOptions,
} from "./screenShare";

function fakeTrack(settings: MediaTrackSettings) {
  return { getSettings: () => settings };
}

describe("screen sharing sources", () => {
  it("reports the actual full-screen source and its native size", () => {
    expect(
      readCaptureTrack(fakeTrack({
        displaySurface: "monitor",
        width: 1920,
        height: 1080,
      })),
    ).toEqual({ surface: "monitor", width: 1920, height: 1080 });
  });

  it("distinguishes windows, tabs and applications", () => {
    expect(readCaptureTrack(fakeTrack({ displaySurface: "window" })).surface).toBe("window");
    expect(readCaptureTrack(fakeTrack({ displaySurface: "browser" })).surface).toBe("browser");
    expect(readCaptureTrack(fakeTrack({ displaySurface: "application" })).surface).toBe("application");
  });

  it("does not invent a source when the browser does not report it", () => {
    expect(readCaptureTrack(fakeTrack({}))).toEqual({
      surface: "unknown",
      width: 0,
      height: 0,
    });
  });

  it("requests monitor capture without excluding monitors", () => {
    const options = screenShareOptions(true) as unknown as Record<string, unknown>;
    expect(options.video).toEqual({ frameRate: 2, displaySurface: "monitor" });
    expect(options.selfBrowserSurface).toBe("exclude");
    expect(options.surfaceSwitching).toBe("exclude");
    expect(options.preferCurrentTab).toBe(false);
    expect(options.monitorTypeSurfaces).toBeUndefined();
  });

  it("still lets the user pick a window or tab when they explicitly choose it", () => {
    expect(screenShareOptions(false).video).toEqual({ frameRate: 2 });
  });

  it("falls back only for unsupported constraints, not a denied user prompt", () => {
    expect(isCaptureOptionsUnsupported(new TypeError("unsupported"))).toBe(true);
    expect(isCaptureOptionsUnsupported({ name: "OverconstrainedError" })).toBe(true);
    expect(isCaptureOptionsUnsupported({ name: "NotAllowedError" })).toBe(false);
    expect(isCaptureOptionsUnsupported({ name: "AbortError" })).toBe(false);
  });
});
