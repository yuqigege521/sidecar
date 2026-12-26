import { describe, expect, it } from "vitest";
import { authCleanupUrl, isAuthCallbackPath } from "./authRedirect";

describe("authCleanupUrl", () => {
  it("removes the callback path after WorkOS has exchanged the code", () => {
    expect(
      authCleanupUrl("https://app.example.com/callback?code=secret&state=xyz"),
    ).toBe("https://app.example.com/");
  });

  it("also removes query strings and fragments", () => {
    expect(authCleanupUrl("https://app.example.com/callback/?foo=1#welcome")).toBe(
      "https://app.example.com/",
    );
  });

  it("leaves ordinary app URLs alone", () => {
    expect(authCleanupUrl("https://app.example.com/")).toBeNull();
    expect(authCleanupUrl("https://app.example.com/chat/callback-help")).toBeNull();
    expect(authCleanupUrl("https://app.example.com/profile")).toBeNull();
  });

  it("supports a differently configured callback path", () => {
    expect(
      authCleanupUrl("https://app.example.com/auth/finish?code=1", "/auth/finish"),
    ).toBe("https://app.example.com/");
  });
});

describe("isAuthCallbackPath", () => {
  it("protects the AuthKit callback from ordinary session routing", () => {
    expect(isAuthCallbackPath("/callback")).toBe(true);
    expect(isAuthCallbackPath("/callback/")).toBe(true);
    expect(isAuthCallbackPath("/")).toBe(false);
    expect(isAuthCallbackPath("/s/a-session")).toBe(false);
  });
});
