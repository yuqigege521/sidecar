import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VoiceChatPanel } from "./VoiceChatPanel";
import type { Id } from "../../convex/_generated/dataModel";
import { setLang } from "../lib/i18n";

const stopSpeaking = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ token: "test-token" }),
}));
vi.mock("../lib/speech", () => ({
  stopSpeaking,
  isSelfEcho: () => false,
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readonly url: string;
  readyState: number = WebSocket.CONNECTING;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    this.readyState = FakeSocket.OPEN;
    FakeSocket.instances.push(this);
  }
  send() {}
  close() { this.readyState = WebSocket.CLOSED; }
}

const stopTrack = vi.fn();
const closeContext = vi.fn(async () => undefined);
const nativeWebSocket = globalThis.WebSocket;
const nativeAudioContext = window.AudioContext;
const nativeMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

describe("realtime voice input controls", () => {
  let root: Root;
  let container: HTMLDivElement;
  const onSendText = vi.fn(async () => undefined);
  const onPlaybackEnabledChange = vi.fn();

  beforeEach(() => {
    setLang("zh");
    vi.useFakeTimers();
    FakeSocket.instances = [];
    stopSpeaking.mockClear();
    onSendText.mockClear();
    onPlaybackEnabledChange.mockClear();
    stopTrack.mockClear();
    closeContext.mockClear();
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: FakeSocket });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }),
      },
    });
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: class {
        sampleRate = 16000;
        destination = {};
        createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        createScriptProcessor() { return { connect() {}, disconnect() {}, onaudioprocess: null }; }
        createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
        close = closeContext;
      },
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(
      <VoiceChatPanel
        sessionId={"session-1" as Id<"sessions">}
        live
        persona="friend"
        onToast={vi.fn()}
        onSendText={onSendText}
        onPlaybackEnabledChange={onPlaybackEnabledChange}
      />,
    ));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: nativeWebSocket });
    Object.defineProperty(window, "AudioContext", { configurable: true, value: nativeAudioContext });
    if (nativeMediaDevices) Object.defineProperty(navigator, "mediaDevices", nativeMediaDevices);
    vi.useRealTimers();
  });

  function lastSocket() {
    return FakeSocket.instances[FakeSocket.instances.length - 1];
  }

  async function begin() {
    const button = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === "开始语音对话",
    )!;
    await act(async () => {
      button.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  function turn(text: string, confidence: number, order = 0) {
    const socket = lastSocket();
    act(() => socket.onmessage?.({ data: JSON.stringify({
      type: "Turn", transcript: text, end_of_turn: true, turn_order: order,
      words: [{ text, start: 0, end: 180, confidence }],
    }) } as MessageEvent));
  }

  it("uses the documented VAD threshold and retains only a confident short answer", async () => {
    await begin();
    const socket = lastSocket();
    expect(new URL(socket.url).searchParams.get("vad_threshold")).toBe("0.35");
    act(() => socket.onmessage?.({ data: JSON.stringify({ type: "Begin" }) } as MessageEvent));
    turn("是", 0.2);
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(onSendText).not.toHaveBeenCalled();
    turn("是的", 0.95, 1);
    await act(async () => { vi.advanceTimersByTime(1800); });
    expect(onSendText).toHaveBeenCalledExactlyOnceWith("是的", true);
  });

  it("stops the microphone and disables old speech output on explicit end", async () => {
    await begin();
    act(() => lastSocket().onmessage?.({ data: JSON.stringify({ type: "Begin" }) } as MessageEvent));
    expect(onPlaybackEnabledChange).toHaveBeenCalledWith(true);
    const button = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === "结束语音",
    )!;
    stopSpeaking.mockClear();
    act(() => button.click());
    expect(stopSpeaking).toHaveBeenCalledOnce();
    expect(onPlaybackEnabledChange).toHaveBeenLastCalledWith(false);
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(closeContext).toHaveBeenCalledOnce();
  });
});
