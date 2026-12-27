// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoShowcase } from "./DemoShowcase";
import { setLang } from "../lib/i18n";

let root: Root;
let host: HTMLDivElement;
const start = vi.fn(() => undefined);

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  setLang("zh");
  start.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "currentSrc", "get").mockImplementation(() => document.querySelector("audio")?.src || "");
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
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

/** Media API is mocked at this boundary only, to test player behavior. Actual WAV playback is browser-tested. */
describe("prerecorded audio scenario player", () => {
  it("starts only from an explicit choice and waits for the next intentional action", async () => {
    await act(async () => root.render(<StrictMode><DemoShowcase onStart={start} /></StrictMode>));
    expect(vi.spyOn(HTMLMediaElement.prototype, "play")).not.toHaveBeenCalled();
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("/demo/exam-01-zh.wav");
    await click('[data-scene-id="exam"]');
    expect(vi.spyOn(HTMLMediaElement.prototype, "play")).toHaveBeenCalledTimes(1);
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("/demo/exam-01-zh.wav");
    await event("ended");
    expect(document.querySelector("#demo-showcase")?.getAttribute("data-step")).toBe("1");
    expect(vi.spyOn(HTMLMediaElement.prototype, "play")).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-demo-primary]")?.textContent).toContain("示例用户");
    await click("[data-demo-primary]");
    expect(vi.spyOn(HTMLMediaElement.prototype, "play")).toHaveBeenCalledTimes(2);
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("/demo/exam-02-zh.wav");
    await event("ended");
    expect(document.querySelector("#demo-showcase")?.getAttribute("data-step")).toBe("2");
    expect(document.querySelector("audio")?.paused).toBe(true);
    expect(vi.spyOn(HTMLMediaElement.prototype, "play")).toHaveBeenCalledTimes(2);
  });

  it("switches to the quiet-preference case and offers a real-conversation handoff only at the end", async () => {
    await act(async () => root.render(<DemoShowcase onStart={start} />));
    expect(document.body.textContent).not.toContain("接下来，换成你来说");
    await click('[data-scene-id="quiet"]');
    const steps = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="选择要听的一句"] button')];
    await act(async () => steps[2].click());
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("/demo/quiet-03-zh.wav");
    await event("ended");
    expect(document.body.textContent).toContain("接下来，换成你来说");
    await act(async () => {
      const action = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("去试试真实对话"));
      if (!(action instanceof HTMLButtonElement)) throw new Error("No real-conversation action");
      action.click();
    });
    expect(start).toHaveBeenCalledOnce();
  });

  it("exposes the full transcript if playback fails", async () => {
    await act(async () => root.render(<DemoShowcase />));
    expect(document.querySelector("details")?.open).toBe(false);
    await event("error");
    expect(document.querySelector('[role="status"]')?.textContent).toContain("音频暂时不可用");
    await click('[role="status"] button');
    expect(document.querySelector("details")?.open).toBe(true);
    expect(document.querySelector("details")?.textContent).toContain("欢迎回来");
  });
});
