/** @vitest-environment jsdom */
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AppShell } from "./AppShell";

vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: () => undefined,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("keeps the AuthKit callback intact while session routing initializes", async () => {
  history.replaceState(null, "", "/callback?code=synthetic&state=synthetic");
  const push = vi.spyOn(history, "pushState");
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <StrictMode>
        <AppShell user={undefined} gate={<div>Authenticating</div>} />
      </StrictMode>,
    ));
    expect(push).not.toHaveBeenCalled();
    expect(location.pathname).toBe("/callback");
    expect(location.search).toBe("?code=synthetic&state=synthetic");
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    history.replaceState(null, "", "/");
  }
});
