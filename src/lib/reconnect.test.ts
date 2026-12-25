import { describe, expect, it } from "vitest";
import { MAX_RECONNECT_ATTEMPTS, nextReconnectAttempt } from "./reconnect";

describe("voice reconnect policy", () => {
  it("backs off 1s, 2s, 4s, then gives up", () => {
    expect(nextReconnectAttempt(0)).toEqual({ attempt: 1, delayMs: 1000 });
    expect(nextReconnectAttempt(1)).toEqual({ attempt: 2, delayMs: 2000 });
    expect(nextReconnectAttempt(2)).toEqual({ attempt: 3, delayMs: 4000 });
    expect(nextReconnectAttempt(3)).toBeNull();
  });

  it("never schedules an out-of-range attempt", () => {
    expect(nextReconnectAttempt(-1)).toEqual({ attempt: 1, delayMs: 1000 });
    expect(nextReconnectAttempt(MAX_RECONNECT_ATTEMPTS + 10)).toBeNull();
  });
});
