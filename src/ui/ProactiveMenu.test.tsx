/** @vitest-environment jsdom */
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { type Doc } from "../../convex/_generated/dataModel";
import { ProactiveMenu } from "./ProactiveMenu";
import { setLang } from "../lib/i18n";

const setAttention = vi.hoisted(() => vi.fn(async () => undefined));
const stopSpeaking = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useMutation: () => setAttention }));
vi.mock("../lib/speech", () => ({ stopSpeaking }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const user = {
  _id: "owner", _creationTime: 0, deviceId: "device", nickname: "Test",
  proactiveEnabled: true, quietHoursEnabled: false, createdAt: 0, lastSeenAt: 0,
  attentionMode: "normal",
} as Doc<"users">;

it("persists quiet mode and stops current speech without changing the old cadence", async () => {
  setLang("zh");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<StrictMode><ProactiveMenu user={user} onToast={() => undefined} /></StrictMode>));
  const open = document.querySelector<HTMLButtonElement>('button[aria-label="主动搭话设置"]');
  if (!open) throw new Error(document.body.innerHTML);
  await act(async () => { open.click(); });
  const quiet = document.querySelector<HTMLButtonElement>('button[aria-label="开启安静模式：只在你主动问时回应"]')!;
  await act(async () => { quiet.click(); });
  expect(setAttention).toHaveBeenCalledWith({ userId: "owner", mode: "respond_only" });
  expect(stopSpeaking).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});
