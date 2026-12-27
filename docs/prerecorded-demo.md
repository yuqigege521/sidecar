## Prerecorded conversation demos

The signed-out showcase uses three scripted, bilingual scenes to illustrate memory, time context, finding useful information, and adjusting how the companion speaks. Agent and example-user voices are distinct synthesized voices, not recordings or imitations of the visitor.

### Interaction

- A deliberate click starts an opening; there is no page-load or scroll-triggered playback.
- Each recording waits for the next deliberate click. The current line's completion event is bound to the active clip and checked against the selected scene/request, so a previous clip cannot advance a new scene.
- Native audio controls, pause, scene selection, keyboard activation and individual line selection are supported. Exactly one active `<audio>` element is used.
- Audio is `preload="none"`; the page requests audio only when playback is requested. An unavailable recording has a complete transcript fallback.
- Completing a scene offers a sign-in/nickname-trial handoff and explicit instructions for the real microphone experience. The demo itself never opens a microphone.
- English and Chinese each use real, prerecorded WAV files in the corresponding language.

### Scripted, not live activity

Memory and search badges describe the scripted example. They are not reads or writes to the visitor's account memory, and not live model or search requests. Visitor time is rendered locally for the time badge; it does not synthesize new recordings or claim to be someone's actual remembered appointment.

The demo's official reference links are:

- Official traffic services portal: <https://gab.122.gov.cn/>. Booking availability, releases and arrangements depend on local official information; no specific schedule is claimed.
- Palace Museum visitor guide: <https://www.dpm.org.cn/singles_detail/259831.html>. The script describes advance reservations and directs visitors to the official page for current arrangements.

### Audio assets and publishing

`public/demo/` contains 22 valid RIFF/WAVE files (11 per language), plus a SHA-256 generation manifest. `scripts/generate-demo-audio.mjs` generates missing files through the existing admin-scoped demonstration TTS path and checks their format, size and digest. It is an explicit build/maintenance operation, not a page-load request. Existing valid files are reused.

`npm run publish-site` uploads static assets recursively and serves them with `audio/wav`, through the existing Convex Site. `convex/http.ts` explicitly exposes only `/demo/manifest.json` and lowercase `.wav` names below `/demo/`; this public-file route uses `pathPrefix`, matching the existing asset route. No new deployment, model worker, media table or public mutation is introduced.

### Verification

- `npx vitest run --project frontend src/ui/demoModel.test.ts src/ui/DemoShowcase.test.tsx` checks scene/audio metadata, explicit gestures, the no-auto-continue interaction, completed-scene handoff and transcript fallback (media APIs mocked only in these component tests).
- `node e2e/audio-demo.cjs` uses the installed Chrome to inspect actual recordings, step progression, pause/scene switching, keyboard control, microphone non-use and the mobile layout. It is not a mocked-playback substitute. Use `node e2e/audio-demo.cjs --live` to exercise the deployed site; the original `--url` option belongs to the separate `e2e/run.cjs` page regression.
- `node scripts/verify-demo-assets.cjs <url>` verifies served bytes, `audio/wav` MIME types and manifest hashes for all 22 clips. Give it a running local-server origin or the deployed site origin.
- Full lint, typecheck and production-build checks include the localized scenario metadata and component tests.

Browser checks do not use real visitor screens, microphones or account memories. WAV headers, durations and browser decoding/progress are not evidence that a human evaluated the voices through physical speakers/headphones.
