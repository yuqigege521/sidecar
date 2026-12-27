// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoShowcase } from "./DemoShowcase";
import { setLang } from "../lib/i18n";

let root: Root;
let host: HTMLDivElement;
let revealed: IntersectionObserverCallback | undefined;
let play: ReturnType<typeof vi.fn<() => Promise<void>>>;
const start = vi.fn(() => undefined);

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  setLang("zh");
  vi.useFakeTimers();
  start.mockClear();
  revealed = undefined;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { revealed = callback; }
    observe() {}
    disconnect() {}
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  play = vi.fn(async () => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => {
    document.querySelector("audio")?.dispatchEvent(new Event("play"));
    return play();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "currentSrc", "get").mockImplementation(() => document.querySelector("audio")?.src || "");
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector);
  if (!button) throw new Error(`Missing button: ${selector}`);
  await act(async () => { button.click(); });
}

async function event(name: string) {
  const player = document.querySelector("audio");
  if (!player) throw new Error("No audio element");
  await act(async () => { player.dispatchEvent(new Event(name, { bubbles: true })); });
}

async function reveal() {
  const callback = revealed;
  if (!callback) throw new Error("Missing viewport observer");
  await act(async () => { callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); });
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

const state = () => document.querySelector("#demo-showcase")?.getAttribute("data-phase");
const selected = () => [...document.querySelectorAll("[data-demo-message] li, [data-demo-message]")];

describe("automatic scroll-triggered conversation demo", () => {
  it("waits for the viewport, then follows the real-ended sequence without per-line clicks", async () => {
    await act(async () => root.render(<StrictMode><DemoShowcase onStart={start} /></StrictMode>));
    expect(document.querySelector('[data-phase="idle"]')).not.toBeNull();
    expect(play).not.toHaveBeenCalled();
    await reveal();
    expect(play).toHaveBeenCalledTimes(1);
    expect(selected()).toHaveLength(1);
    // Repeated viewport observations must not restart this page's story.
    await reveal();
    expect(play).toHaveBeenCalledTimes(1);
    await event("ended");
    expect(state()).toBe("gap");
    expect(document.body.textContent).toContain("示例用户正在回复");
    expect(document.querySelector("[data-demo-loading]")).not.toBeNull();
    await advance(1099);
    expect(play).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(play).toHaveBeenCalledTimes(2);
    expect(selected()).toHaveLength(2);
    for (let index = 1; index < 5; index++) {
      await event("ended");
      await advance(1100);
      expect(play).toHaveBeenCalledTimes(Math.min(index + 2, 5));
    }
    expect(selected()).toHaveLength(5);
    expect(state()).toBe("finished");
    expect(document.body.textContent).toContain("接下来，换成你来说");
    expect(start).not.toHaveBeenCalled();
    await reveal();
    expect(play).toHaveBeenCalledTimes(5);
  });

  it("pauses and resumes the gap timer without advancing while paused", async () => {
    await act(async () => root.render(<DemoShowcase />));
    await reveal();
    await event("ended");
    await click("[data-demo-control]");
    await advance(4000);
    expect(state()).toBe("paused");
    expect(play).toHaveBeenCalledTimes(1);
    await click("[data-demo-control]");
    await advance(1100);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("explains a browser sound restriction and unlocks the entire sequence in one gesture", async () => {
    play.mockRejectedValueOnce({ name: "NotAllowedError" });
    await act(async () => root.render(<DemoShowcase />));
    await reveal();
    expect(state()).toBe("blocked");
    expect(document.body.textContent).toContain("浏览器需要一次互动");
    play.mockResolvedValue(undefined);
    await click("[data-demo-control]");
    expect(state()).toBe("playing");
    expect(play).toHaveBeenCalledTimes(2);
    await event("ended");
    await advance(1100);
    expect(selected()).toHaveLength(2);
    expect(play).toHaveBeenCalledTimes(3);
  });

  it("switches scenarios and can play the real-conversation handoff", async () => {
    await act(async () => root.render(<DemoShowcase onStart={start} />));
    await click('[data-scene-id="quiet"]');
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("/demo/quiet-01-zh.wav");
    await reveal();
    expect(document.querySelector("#demo-showcase")?.getAttribute("data-scene")).toBe("quiet");
    for (let index = 0; index < 3; index++) {
      await event("ended");
      await advance(1100);
    }
    expect(state()).toBe("finished");
    expect(document.querySelector("#demo-showcase")?.getAttribute("data-scene")).toBe("quiet");
    const action = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("去试试真实对话"));
    if (!(action instanceof HTMLButtonElement)) throw new Error("No real-conversation handoff");
    await act(async () => action.click());
    expect(start).toHaveBeenCalledOnce();
  });

  it("keeps the script available and advances honestly when audio fails", async () => {
    await act(async () => root.render(<DemoShowcase />));
    await reveal();
    await reveal();
    await event("error");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("音频暂时不可用");
    await advance(1100);
    expect(selected()).toHaveLength(2);
  });

  it("cancels a pending transition on unmount", async () => {
    await act(async () => root.render(<DemoShowcase />));
    await reveal();
    await event("ended");
    await act(async () => root.unmount());
    await advance(4000);
    expect(play).toHaveBeenCalledTimes(1);
  });
});
