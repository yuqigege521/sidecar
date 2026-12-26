import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import "./index.css";
import App from "./App.tsx";
import { authCleanupUrl } from "./lib/authRedirect";

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);

// WorkOS AuthKit is on when a client id was baked in at build time (see
// convex.json authKit.localEnvVars). Without it the app uses its device-based
// nickname sign-in.
const workosClientId = import.meta.env.VITE_WORKOS_CLIENT_ID as string | undefined;
const workosRedirectUri =
  (import.meta.env.VITE_WORKOS_REDIRECT_URI as string | undefined) ??
  `${window.location.origin}/callback`;

export default function Root() {
  if (!workosClientId) {
    return (
      <ConvexProvider client={convex}>
        <App />
      </ConvexProvider>
    );
  }
  return (
    <AuthKitProvider
      clientId={workosClientId}
      // Intentional public-client flow: refresh tokens live in localStorage and
      // rotate via WorkOS. Unlike HttpOnly cookies, browser scripts can read them.
      devMode={true}
      redirectUri={workosRedirectUri}
      onRedirectCallback={() => {
        // AuthKit exchanges the code and strips its query params, but leaves
        // /callback as the pathname. Finish the SPA navigation without reload.
        const home = authCleanupUrl(
          window.location.href,
          new URL(workosRedirectUri).pathname,
        );
        if (home) window.history.replaceState(null, "", home);
      }}
    >
      <ConvexProviderWithAuthKit client={convex} useAuth={useAuth}>
        <App />
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
