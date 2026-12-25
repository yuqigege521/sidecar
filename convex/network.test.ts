import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithDeadline } from "./network";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchWithDeadline", () => {
  it("passes an abort signal without changing the request itself", async () => {
    const transport = vi.fn<(url: RequestInfo | URL, init: RequestInit) => Promise<Response>>(async () => new Response("ok"));
    vi.stubGlobal("fetch", transport);
    const response = await fetchWithDeadline("https://example.test/chat", {
      method: "POST",
      headers: { authorization: "Bearer test", "content-type": "application/json" },
      body: JSON.stringify({ prompt: "hello" }),
    });
    expect(await response.text()).toBe("ok");
    expect(transport).toHaveBeenCalledOnce();
    const args = transport.mock.calls[0];
    expect(args[0]).toBe("https://example.test/chat");
    expect(args[1].signal).toBeInstanceOf(AbortSignal);
    expect(args[1].body).toContain("hello");
    expect(args[1].headers).toEqual({ authorization: "Bearer test", "content-type": "application/json" });
  });

  it("aborts an unresponsive request rather than leaving it hanging", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      await new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error(String(init.signal.reason))));
      });
    }));
    const pending = fetchWithDeadline("https://example.test/slow", undefined, 10);
    const assertion = expect(pending).rejects.toThrow("AI_REQUEST_TIMEOUT");
    await vi.advanceTimersByTimeAsync(20);
    await assertion;
  });

  it("propagates an SDK cancellation to the underlying request", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      await new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error(String(init.signal.reason))));
      });
    }));
    const upstream = new AbortController();
    const pending = fetchWithDeadline("https://example.test/cancel", { signal: upstream.signal });
    const assertion = expect(pending).rejects.toBeInstanceOf(Error);
    upstream.abort();
    await assertion;
  });
});
