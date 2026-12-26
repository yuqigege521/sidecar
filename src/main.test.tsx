/** @vitest-environment jsdom */
import { expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({ authProvider: () => null }));
vi.mock("@workos-inc/authkit-react", () => ({
  AuthKitProvider: fakes.authProvider, useAuth: () => ({}),
}));
vi.mock("@convex-dev/workos", () => ({ ConvexProviderWithAuthKit: () => null }));
vi.mock("convex/react", () => ({ ConvexProvider: () => null, ConvexReactClient: class {} }));
vi.mock("react-dom/client", () => ({ createRoot: (): { render: ReturnType<typeof vi.fn> } => ({ render: vi.fn() }) }));
vi.mock("./index.css", () => ({}));

it("uses the authorized public-client refresh-token storage mode", async () => {
  vi.stubEnv("VITE_WORKOS_CLIENT_ID", "client_test");
  const { default: Root } = await import("./main");
  const rendered = Root();
  expect(rendered.type).toBe(fakes.authProvider);
  expect(rendered.props.devMode).toBe(true);
  vi.unstubAllEnvs();
});
