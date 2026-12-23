# Hackathon log

- **Project:** Sidecar 旁白
- **Event:** Build Break
- **What it does:** A voice-first companion that chats with you out loud, remembers what you tell it, watches a shared screen when you let it, and brings up topics or follow-ups on its own.
- **Live app:** https://outgoing-mouse-31.convex.site
- **Repo:** https://github.com/yuqigege521/sidecar
- **Frontend:** Convex static hosting
- **Convex deployment:** https://outgoing-mouse-31.convex.cloud
- **Components:** @convex-dev/agent
- **Partner stack:** convex, workos, firecrawl, assemblyai, supermemory
- **Convex features:** schema, tables, indexes, queries, mutations, actions, HTTP actions, file storage, scheduled functions, crons, full-text search, realtime queries
- **Auth:** WorkOS
- **AI models:** gpt-4o-mini (code default in `convex/llm.ts`; the deployment picks the real model through `OPENAI_MODEL`)
- **Started:** 2026-12-22T21:10:58Z
- **Last updated:** 2026-12-23T09:31:07Z

## Partner evidence

- **Convex:** schema, queries, mutations, actions, HTTP actions serving the built frontend, file storage for screenshots, voice clips and site files, scheduled follow-ups, proactive cron, full-text search, realtime feed, agent component (`convex/schema.ts`, `convex/sidecar.ts`, `convex/ai.ts`, `convex/proactive.ts`, `convex/crons.ts`, `convex/convex.config.ts`, `convex/http.ts`, `convex/site.ts`, `src/App.tsx`)
- **WorkOS:** AuthKit sign-in: the gate redirects to the hosted AuthKit login, Convex validates the JWT via `convex/auth.config.ts`, `loginWithWorkos` / `me` map the WorkOS identity to a user row (`convex/auth.config.ts`, `convex/users.ts`, `convex.json`, `src/main.tsx`, `src/App.tsx`)
- **Firecrawl:** web search for chat research and proactive topic material (`convex/web.ts`, `convex/ai.ts`, `convex/proactive.ts`)
- **AssemblyAI:** realtime streaming transcription over the v3 WebSocket with temporary tokens for voice chat, one-shot push-to-talk transcription, and text-to-speech for spoken replies (`convex/voice.ts`, `convex/tts.ts`, `convex/ttsStore.ts`, `src/App.tsx`)
- **Supermemory:** user profile and memory writes through the namespace API, key configured on the deployment (`convex/supermemory.ts`, `convex/ai.ts`, `convex/proactive.ts`)

## Log

### 2026-12-22
Started from the Convex React (Vite) template and turned it into Sidecar 旁白 (roast / commentator / coach personas). A browser shares its screen, the server stores the snapshot, an action calls any OpenAI-compatible vision model through the `@convex-dev/agent` thread and saves a scored remark; remarks stream to the page and are spoken with the browser's speech synthesis. Push-to-talk voice input is transcribed by AssemblyAI (`convex/voice.ts`), sessions end with a scorecard, and remarks can be searched (`convex/sidecar.ts`, `convex/ai.ts`, `convex/voice.ts`, `src/App.tsx`). Deployed to the Convex cloud dev deployment; the vision and voice keys are not set yet, so the UI shows a setup hint instead of remarks. Not a Git repository, so the date comes from file timestamps and this was verified through the Vite dev server.

### 2026-12-22
Repositioned Sidecar toward a voice-first companion (老友/陪玩): device-based sign-in, one long-lived chat per user, realtime voice chat with AssemblyAI streaming (temporary token, 16 kHz PCM, talking over the agent stops its speech) and replies that carry the latest three shared-screen snapshots plus remembered facts. The model now decides per message whether to search the web with Firecrawl and extracts durable memories into Convex and Supermemory (optional until `SUPERMEMORY_API_KEY` is set), schedules follow-up topics such as asking how an exam went, and a 30-minute cron looks for something to bring up for users with proactive check-ins on. The UI gained a login step, the 老友 persona, a memories panel, a "让它找个话题" button and automatic screenshots every 5–15 s while sharing (`convex/schema.ts`, `convex/users.ts`, `convex/llm.ts`, `convex/ai.ts`, `convex/web.ts`, `convex/supermemory.ts`, `convex/proactive.ts`, `convex/crons.ts`, `convex/voice.ts`, `convex/sidecar.ts`, `src/App.tsx`).

### 2026-12-22
Put the built frontend online on the Convex deployment itself: the Vite production bundle is uploaded to Convex file storage and served by HTTP actions at `https://outgoing-mouse-31.convex.site` (`/`, `/index.html`, `/convex.svg`, `/assets/*`), registered in a `siteFiles` table, so the app opens from one URL without a dev server pointing at the cloud deployment. Verified in a headless browser: the login screen renders, signing in shows the landing page, and there are no failed requests (`convex/http.ts`, `convex/site.ts`, `convex/schema.ts`, `scripts/publish-site.mjs`, `package.json`, `dist/`).

### 2026-12-22
Redesigned the frontend into a dark glass look (animated gradient stage, glass cards, gradient buttons, a voice orb with ring ripple and equalizer while listening, persona tiles, memories panel, toast) and added a project README; published the new build to `https://outgoing-mouse-31.convex.site`, and the site publisher now removes stale hashed assets from earlier builds. Verified the live URL in a headless browser across the login, landing and session screens with no console errors, then initialized Git and published the repository at https://github.com/yuqigege521/sidecar (`src/App.tsx`, `src/index.css`, `index.html`, `README.md`, `scripts/publish-site.mjs`, `convex/site.ts`).

### 2026-12-22
The dark glass restyle was rejected as still ugly, so I looked at how voice AI product sites (ElevenLabs, Cartesia, Vapi, Sesame) actually present themselves and rebuilt the UI in that light editorial direction: warm cream background with soft pastel washes and grain, extra-large tightly tracked headlines, a row of soft-glowing gradient orbs as the hero visual (selected persona grows to the center orb with a ripple ring; the voice panel uses the same orb with a mic bubble), black pill buttons, white cards with hairline borders and lots of whitespace, persona orbs instead of icon tiles, and monospace time chips. Published the build to `https://outgoing-mouse-31.convex.site`, refreshed the README screenshots, and verified login, landing and session in a headless browser with no console errors (`src/App.tsx`, `src/index.css`, `index.html`, `docs/screenshots/`).

### 2026-12-22
Replaced every emoji in the UI with hand-drawn 24px stroke SVG icons (shared stroke style): two-person glyph for 老友, grinning face for 损友, mic with sound waves for 解说员, cap + check for 教练, flag for the scorecard, sparkle for 主动搭话 / 让它找个话题, chip for the memory panel, close and chevron glyphs; error remarks now show a text 出错了 chip instead of a warning emoji, and the summary text drops its emoji prefixes. Republished to `https://outgoing-mouse-31.convex.site`, refreshed screenshots, verified live (`src/App.tsx`, `convex/ai.ts`, `docs/screenshots/`).

### 2026-12-22
Added a voice style picker to the chat feed: a pill in the feed header opens a popover listing every voice the browser's speech synthesis reports (Chinese voices first) plus four delivery styles (自然 / 低沉 / 清亮 / 连珠炮 — rate and pitch presets) and a 试听一句 preview button; the choice is stored in `localStorage` (`sidecar_voice`) and applied by `speakText` on top of the persona pitch. Republished and verified live in a headless browser: 7 voices listed, switching to 低沉 updates the pill and persists (`src/App.tsx`, `docs/screenshots/`).

### 2026-12-22
Switched spoken replies to AssemblyAI Text-to-Speech (the browser voice stays as a fallback): a new `tts.speak` action posts the line to `tts.us.assemblyai.com/v1/speech` (wav, language chinese/cantonese), stores the audio in Convex file storage and caches it in a `ttsClips` table keyed by voice + language + text, so repeated lines are not billed twice. The voice pill now has a 朗读引擎 switch (AssemblyAI TTS / 浏览器语音), 8 AssemblyAI voices (Hongbin 普通话, Hei-tung 粤语, Selena, Charlotte, Montgomery, Wallace, Arno, Darla), the four style presets scale playback rate, and barge-in stops the audio clip as well as speech synthesis. Verified live in a headless browser: the picker lists the voices, 试听一句 fetches the cached clip, engine choice persists (`convex/tts.ts`, `convex/ttsStore.ts`, `convex/schema.ts`, `src/App.tsx`, `README.md`, `docs/screenshots/voice-picker.png`).

### 2026-12-22
Phone-width polish: at 390 px the orb hero and the four persona orbs overflowed the page (scrollWidth 443) and the orb row was cropped on the login screen; the feed header pills squeezed onto two lines and the 选择屏幕 button wrapped. Added a `useIsNarrow` hook so the hero shows three orbs (56/104/60) and the persona picker shrinks (96/58/42) below 640 px, made the feed header wrap cleanly with nowrap pills and a `min(20rem, 100vw − 2.5rem)` popover, and kept small buttons on one line. Re-measured on the live URL: landing and session scrollWidth both 390 = viewport, zero console errors; README now shows the mobile screenshots (`src/App.tsx`, `docs/screenshots/mobile-landing.png`, `docs/screenshots/mobile-session.png`, `README.md`).

### 2026-12-23
Added the first automated tests: vitest with two projects — `convex` (edge-runtime) runs convex-test against the schema for users, memories dedupe, topics, sessions, remarks, deleteSession cleanup, site files, the TTS clip cache and the WorkOS user mutations; `frontend` (jsdom) covers the tolerant model-output parsers, the audio downsampler and the voice-preference storage (including migration of old saves). 49 tests, all passing. Pulled the pure helpers out of `convex/ai.ts` and `src/App.tsx` into `convex/parse.ts` and `src/lib/{voice,audio}.ts` so both can be tested without Convex or a browser (`convex/parse.ts`, `convex/parse.test.ts`, `convex/sidecar.test.ts`, `src/lib/voice.ts`, `src/lib/audio.ts`, `src/lib/*.test.ts`, `vitest.config.ts`, `package.json`).

### 2026-12-23
Added an Electron desktop shell that loads the same live web app and connects to the same Convex deployment: tray icon with show/hide, capture-now and quit, a global Ctrl+Shift+Space hotkey that grabs the primary screen via `desktopCapturer` (no browser screen picker) and pushes it to the page, and a preload bridge (`window.sidecarDesktop`) the ScreenPanel uses to upload and comment on the capture. When the desktop bridge is present the screen panel shows a 桌面模式 badge and the auto cadence works without first sharing. Smoke-tested: window loads the live URL, capture returns a JPEG (`electron/main.cjs`, `electron/preload.cjs`, `electron/icon.png`, `src/lib/desktop.ts`, `src/App.tsx`, `package.json`).

### 2026-12-23
Turned on WorkOS AuthKit sign-in: `convex/auth.config.ts` validates AuthKit JWTs, `convex/users.ts` gained `loginWithWorkos` / `me` (one user row per WorkOS identity, keyed by `workosId`), the app wraps `ConvexProviderWithAuthKit` + `AuthKitProvider` in `src/main.tsx` and shows a WorkOS sign-in gate instead of the nickname form when `VITE_WORKOS_CLIENT_ID` is present (device sign-in stays as the fallback), `/callback` is routed for the AuthKit redirect, and `convex.json` registers the redirect URIs / homepage / CORS so the deploy configures the WorkOS environment. Verified live: the gate appears, clicking it redirects to the hosted AuthKit login with our client id, and `/callback` serves the app (`convex/auth.config.ts`, `convex/users.ts`, `convex/schema.ts`, `convex/http.ts`, `convex.json`, `src/main.tsx`, `src/App.tsx`, `src/lib/desktop.ts`).

### 2026-12-23
Cursor polish: browsers render `<button>` with the arrow cursor by default, so the interface never signalled what was clickable. Added base cursor rules in `src/index.css`: every clickable control (buttons, selects, labels, `role=button/tab/menuitem/option`) gets `cursor: pointer`; disabled controls (including `aria-disabled`) get `not-allowed`; text inputs keep `text`; checkboxes/radios/range get `pointer`. Buttons also get `user-select: none` and `-webkit-tap-highlight-color: transparent` so a quick double click no longer selects their label on touch or desktop. Verified live with a DOM probe: button → pointer, disabled → not-allowed, text input → text, select/checkbox → pointer, button `user-select` → none (`src/index.css`).
