import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { sessionIdFromPath, sessionPath } from "./sessionRoute";

describe("session routes", () => {
  it("round-trips an opaque Convex session ID", () => {
    const id = "j57session0123456789" as Id<"sessions">;
    expect(sessionIdFromPath(sessionPath(id))).toBe(id);
  });
  it("does not guess a session for the homepage, bad paths or odd arguments", () => {
    expect(sessionIdFromPath("/")).toBeNull();
    expect(sessionIdFromPath("/s/")).toBeNull();
    expect(sessionIdFromPath("/s/short")).toBeNull();
    expect(sessionIdFromPath("/s/not-an-id/../me")).toBeNull();
    expect(sessionIdFromPath("/s/%E0%A4%A")).toBeNull();
  });
  it("only ever produces an application-relative route", () => {
    expect(sessionPath("j57session0123456789" as Id<"sessions">)).toBe(
      "/s/j57session0123456789",
    );
  });
});
