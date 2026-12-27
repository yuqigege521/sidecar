// Close friend — the root component: picks WorkOS AuthKit or the device-mode flow
// based on whether a WorkOS client id was baked in at build time.
//
// The screens live in src/ui/*: Landing (home), SessionView (a conversation),
// ProfileView (account + usage) and AppShell (signed-in chrome). The speech
// engine is src/lib/speech.ts.

import { useState } from "react";
import { WORKOS_ENABLED } from "./lib/workosAuth";
import { DeviceRoot, WorkosRoot } from "./ui/Auth";

export default function App() {
  // “先试用” skips the WorkOS gate and uses the device-local sign-in.
  const [trial] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidecar_trial") === "1";
    } catch {
      return false;
    }
  });
  return WORKOS_ENABLED && !trial ? <WorkosRoot /> : <DeviceRoot />;
}
