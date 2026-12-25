import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const nodeRequire = createRequire(import.meta.url);
const { availableDisplays, focusPixels } = nodeRequire("../../electron/displays.cjs") as {
  availableDisplays: (displays: Array<Record<string, unknown>>, selectedId: number, primaryId?: number) => Record<string, unknown> | null;
  focusPixels: (focus: { x: number; y: number; w: number; h: number }, bounds: { width: number; height: number }) => { x: number; y: number; w: number; h: number };
};

describe("multi-display capture mapping", () => {
  const monitors = [
    { id: 1, primary: true, label: "main", bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: 42, primary: false, label: "right", bounds: { x: 1920, y: 0, width: 1280, height: 720 } },
  ];
  it("uses a selected second monitor instead of always the primary one", () => {
    expect(availableDisplays(monitors, 42)?.label).toBe("right");
  });
  it("falls back to primary for unknown or disconnected ids", () => {
    expect(availableDisplays(monitors, 99)?.label).toBe("main");
    expect(availableDisplays([], 42)).toBeNull();
  });
  it("computes focus rectangles using the selected monitor's physical bounds", () => {
    const result = focusPixels({ x: 0.5, y: 0.25, w: 0.1, h: 0.1 }, monitors[1].bounds);
    expect(result).toEqual({ x: 640, y: 180, w: 128, h: 72 });
  });
});
