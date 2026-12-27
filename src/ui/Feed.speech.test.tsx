import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Feed } from "./Feed";
import type { Doc } from "../../convex/_generated/dataModel";
import { getFunctionName } from "convex/server";

const speech = vi.hoisted(() => ({
  stopSpeaking: vi.fn(),
  enqueueSpeech: vi.fn(),
  speakText: vi.fn(),
}));
const state = vi.hoisted(() => ({ remarks: [] as Array<{
  _id: string;
  role: string;
  kind: string;
  text: string;
  createdAt: number;
  streaming?: boolean;
}> }));
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ url: null }),
  useMutation: () => async () => undefined,
  useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(query) === "sidecar:listRemarks" ? state.remarks : [],
}));
vi.mock("../lib/speech", () => speech);
vi.mock("./commonUtils", () => ({
  errorMessage: () => "", notifyBackground: vi.fn(), clearUnread: vi.fn(),
}));
vi.mock("./VoicePicker", () => ({ VoicePicker: () => null }));
vi.mock("./Remark", () => ({ RemarkCard: () => null }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const session = {
  _id: "session-1", _creationTime: 0, persona: "friend",
  status: "live", title: "speech control", startedAt: 0,
} as Doc<"sessions">;

describe("ending voice cancels pending speech", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    speech.stopSpeaking.mockClear();
    speech.enqueueSpeech.mockClear();
    speech.speakText.mockClear();
    state.remarks = [];
  });

  it("ignores an old streamed completion, including when a new turn enables audio", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const render = (enabled: boolean) => act(async () => root.render(
      <Feed session={session} onToast={vi.fn()} autoEnabled speechEnabled={enabled} />,
    ));
    await render(true);
    state.remarks = [{
      _id: "old-answer", role: "agent", kind: "reply",
      text: "第一句。", createdAt: 100, streaming: true,
    }];
    await render(true);
    expect(speech.enqueueSpeech).toHaveBeenCalledWith("第一句。", "friend", expect.anything());


    await render(false);
    speech.enqueueSpeech.mockClear();
    speech.speakText.mockClear();
    // The response that was already being generated arrives just after stop.
    state.remarks = [{
      _id: "old-answer", role: "agent", kind: "reply",
      text: "第一句。停止后才完成的第二句。", createdAt: 100,
    }];
    await render(false);
    expect(speech.speakText).not.toHaveBeenCalled();
    expect(speech.enqueueSpeech).not.toHaveBeenCalled();

    // A later deliberate user turn may output again, but it never re-activates
    // playback of the cancelled response.
    state.remarks.push({
      _id: "new-input", role: "user", kind: "user",
      text: "下一个问题", createdAt: 110,
    });
    await render(true);
    expect(speech.speakText).not.toHaveBeenCalled();
    expect(speech.enqueueSpeech).not.toHaveBeenCalled();
    state.remarks.push({
      _id: "new-answer", role: "agent", kind: "reply",
      text: "新问题的回复。", createdAt: 120,
    });
    await render(true);
    expect(speech.speakText).toHaveBeenCalledOnce();
    expect(speech.speakText).toHaveBeenCalledWith("新问题的回复。", "friend", expect.anything());
    act(() => root.unmount());
    container.remove();
  });
});
