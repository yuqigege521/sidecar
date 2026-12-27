# Close friend

一个用**语音**陪你聊天的 AI 搭子：看得见你分享的屏幕，记得你说过的事，还会主动回来找你搭话。

> This documents the current product; earlier descriptions remain below as implementation history.
>
> [安静与双帧按需看图的行为和隐私边界](docs/quiet-and-frames.md)

Built for **Build Break** (https://buildbreak.sh) with **Convex**, **AssemblyAI**, **Firecrawl** and **Supermemory**.

## Live app

- App: https://outgoing-mouse-31.convex.site — the app opens straight from Convex HTTP actions.

| Login | Landing | Session |
| --- | --- | --- |
| ![login](docs/screenshots/login.png) | ![landing](docs/screenshots/landing.png) | ![session](docs/screenshots/session.png) |

| Mobile landing | Mobile session |
| --- | --- |
| ![mobile landing](docs/screenshots/mobile-landing.png) | ![mobile session](docs/screenshots/mobile-session.png) |

| Personal center · usage |
| --- |
| ![profile usage](docs/screenshots/profile-usage.png) |

| Screenshot lightbox: independent top layer |
| --- |
| ![screenshot lightbox after another frame arrived](docs/screenshots/lightbox.png) |

| English landing | English sign-in gate |
| --- | --- |
| ![landing en](docs/screenshots/landing-en.png) | ![gate en](docs/screenshots/gate-en.png) |

## What it does

- **⚡ 一键语音开聊** — the landing page now has a primary “语音开聊” button (next to “打字聊天 →”): it opens the conversation and the voice panel starts listening by itself, so “打开 → 说话” is one click instead of three.
- **🎙 语音对话** — press “开始语音对话” (or come in through “语音开聊”) and just talk. Your mic is streamed (16 kHz PCM) to AssemblyAI’s real-time streaming WebSocket through a short-lived token minted on the server. Finalized turns wait for a **1.8 s quiet window** (`src/lib/utterance.ts`): a substantive new partial cancels the countdown, and later finals are merged into one user message instead of producing a reply for every pause. The streaming connection uses AssemblyAI's semantic/entity-aware turn detection with `min_turn_silence: 700` and `max_turn_silence: 1600`. Lone fillers (嗯 / 嗯哼 / 呃 / hmm…) never become a new question, and barge-in waits for substantive recognized text rather than `SpeechStarted` alone. The agent replies out loud — by default through **AssemblyAI Text-to-Speech** (`convex/tts.ts`, cached in Convex file storage), with the browser’s speech synthesis as a fallback. The voice pill in the chat header lets you pick the engine, a voice (8 AssemblyAI voices incl. Mandarin Hongbin and Cantonese Hei-tung, or any browser voice) and a delivery style (自然 / 低沉 / 清亮 / 连珠炮). Start talking while it speaks and it stops (barge-in). Push-to-talk transcriptions are flagged as spoken too, so the model knows they may contain ASR slips. Spoken lines queue: a new screen remark or proactive line waits for the sentence on air to finish, while an answer to something you just said still jumps the queue (and barge-in still stops it). Open-mic self-echo is filtered: the mic's transcript is compared with up to 8 recently spoken sentences (`src/lib/echo.ts`, `src/lib/speech.ts`), with a longer comparison window while audio is still playing. Echoes and lone fillers are ignored instead of being sent back as user messages. Chat replies stream: the model's JSON is consumed with `streamText` and, as soon as it says `searchQuery: null`, every completed sentence of `reply` is written to the remark (`streaming: true`) so the chat shows it and the voice starts speaking it while the rest is still being generated; the client queues new sentences behind the one playing (`enqueueSpeech`) and only reads out complete sentences (`sentencePrefix`). If the model asks for a web search instead, no draft is spoken — the searched answer arrives as one final reply. Longer replies are split into sentences; every sentence is synthesized in parallel and played in order, so the first sentence starts while the rest are still being made.
- **🖥 屏幕感知** — share a screen (or one window / tab) with the browser picker. The client grabs the first frame immediately, then keeps capturing every 5 s or 15 s depending on the cadence you pick (or stays silent). “让它看一眼” grabs one on demand. Auto-cadence frames are fingerprinted client-side (`src/lib/frames.ts`, an average hash of a 16×9 grayscale sample): when a frame looks the same as the last one sent, the upload and model call are skipped (“画面没变，这次跳过”); the cadence offers 静默 / 很少 45s / 偶尔 15s / 话痨 5s, the button and the desktop hotkey always send, and while an answer to you is on its way the friend stays quiet instead of reacting to the screen. When a frame is sent, the vision model may also decide it has nothing to say — it answers `{"skip":true}` and no remark is posted (the activity label still updates). Everything it does say is stored in Convex file storage; the latest screenshots also travel with your next chat messages. Screenshots are deleted automatically 24 hours after they are taken (hourly cron, `convex/cleanup.ts`); “暂停看屏” stops every capture instantly (button, cadence and desktop hotkey). If several frames are queued from fast auto-capture, only the newest one gets a remark (older queued frames bow out, so remarks never arrive out of order). When the same screen has not changed for two minutes, the cadence sends one frame anyway with `note: "same-screen-2m"`: the prompt tells the model the user may be stuck, so it can give a short hint (`intent: hint`) or skip. Frames are captured 1024 px wide at JPEG 0.72 (desktop captures 1280 px). Change-triggered capture (`changeTriggered`, `peekVideoSignature` in `src/lib/frames.ts`): while sharing, the panel peeks at the video every 2 s and, when the screen changed noticeably (over 22% of hash bits) and the last send is at least 4 s old, sends right away with `note: "changed"` — a quiet screen is still never sent twice, so noticing events doesn't mean continuous viewing. A changed look also gets the frame before it (`reactToSnapshot` adds the previous fresh screenshot within 90 s), so one call can talk about what just happened (上一帧 → 这一帧). Hourly look budget brake: `sidecar.look` counts the session's snapshots in the trailing hour (`looksInLastHourInternal`) and past `LOOK_BUDGET_PER_HOUR` (120, `convex/lookBudget.ts`) drops the frame (`{snapshotId: null, overBudget: true}`), deletes the upload, and the client pauses auto-captures for 5 minutes ("这个小时看屏额度用完了").
- **⭕ 指着屏幕说** — when a screen remark refers to something specific (a button, an error line, a number), the vision model also returns a normalized `focus` box — and **chat replies can point too**: the reply JSON has an optional `focus` box relative to the newest screenshot (attached to the reply as its `snapshotId`), so asking “该点哪个按钮？” gets an answer with the box on the screenshot and, in the desktop app, a ring on the real screen; the chat shows that screenshot with a pulsing ring around the box (click to zoom), and in the **desktop app** a click-through transparent overlay draws a fading ring + caption on the real screen for ~3.5 s while it speaks (and a “在屏幕上指出来” button re-points on demand). (`convex/parse.ts` `toFocus`, `remarks.focus`, `src/App.tsx` `RemarkShot`/`FocusRing`, `electron/overlay.html`, `electron/main.cjs` `showPoint`)
- **🎮 看得出你在干什么** — every screen remark also carries a short `activity` label (“在玩《英雄联盟》”/“在写代码”) that is stored on the snapshot. The feed shows it (“它看出你在：…”), the next chat reply knows what you were just doing, and proactive openers (“让它找个话题” / cron) use it to talk about the game and pick up the recent thread instead of repeating it. If the model recognises the game by name it is sedimented as a memory (`常玩《英雄联盟》`) for later chats.
- **连接可靠性** — microphone disconnects show a reconnecting state and retry with 1 / 2 / 4-second backoff, at most three times; manual stop, account/session switches and unmount cancel pending retries. Shared external-request helpers add bounded deadlines and cancellation propagation (`convex/network.ts`), without blindly retrying billable model calls.
- **会话链接** — every conversation gets a `/s/:sessionId` path. Refresh and browser Back / Forward restore the same conversation; access still requires the owning account, so these are not public share links. Switching accounts or leaving the conversation stops its current speech.
- **显示器选择与定位** — Electron lists physical displays for the “屏幕感知” panel and captures the selected one (`electron/displays.cjs`, `main.cjs`, `preload.cjs`). Each desktop snapshot stores its originating `displayId`, and the point overlay uses that display's actual bounds for both positive and negative multi-monitor coordinates.
- **近期画面时间线** — `snapshots.sceneTimelineInternal` reads the latest 12 snapshots, removes empty/old labels, compresses consecutive repeats, and keeps at most four recent phases (last 15 minutes) with actual timestamps. The bounded text is shared by replies and proactive openers; it is explicitly presented as intermittent screenshot context, not continuous video or authoritative game-state replay, and incurs no additional LLM call.
- **并行取数** — a reply fetches its inputs side by side (chat history, memory profile, semantic recall, screenshots, latest screen activity — and, for screen remarks, the screenshot and the memory block), so it waits for the slowest call instead of all of them in turn (`convex/ai.ts`).
- **🧠 长期记忆** — after every exchange the model extracts facts, preferences and events about you. They are saved to a Convex `memories` table (shown in the “它记得的你” panel, where each line can be edited in place (“改”) or deleted one by one, and there is a “记一条” input to add a memory by hand (stored locally with `source: manual` and in Supermemory via `memorySync.rememberMemory`) — an edit keeps Supermemory in step through `memorySync.syncMemoryAfterEdit` — and the panel has a two-step “清空我的全部数据” button that wipes sessions, screenshots, remarks, memories and topics) and to Supermemory (namespace = your user). Before each reply the always-on profile plus local memories are injected, and Supermemory is also asked to semantically search the user's older memories for the current message (and again with the web search query when the model decides to search), with duplicates dropped.
- **🌐 联网搜索** — when a reply needs fresh information the model asks for a web search, Firecrawl searches, and the answer is rewritten from the results (marked `#联网`). Screen lines can look things up too: the remark JSON may carry a `searchQuery` (e.g. what an item or skill does), Firecrawl searches and a second pass rewrites the line with the results, tagged `#联网`.
- **✨ 主动搭话** — if you mention something that resolves later (“驾照考试在下个月”), it schedules a follow-up and comes back to ask how it went. A 30-minute cron looks for something to bring up for users with proactive check-ins on, using memories, the latest screen activity and the recent chat lines + optional web search. A second 5-minute cron (`proactive.gameChatTick`) covers the quiet-play case: when you have fresh screen activity but haven't typed for a while and the friend hasn't spoken in 12 minutes, it opens a natural game-related line (a curious question about the screen or an apt remark, with web search if needed). The header pill opens the proactive settings: on/off, cadence (偶尔 90 分钟 / 常聊 45 分钟 / 话痨 20 分钟) and **安静时段** (quiet hours, default 23:00–08:00 local, with start/end hour pickers in the menu — the cron skips those hours, and a scheduled follow-up that would land at night is re-scheduled for the morning). The manual “让它找个话题” button ignores quiet hours.
- **人格** — 老友 (default: a friend who plays along, chats about anything, and asks curious questions about what's on your screen — 你在做什么 / 这个道具是干嘛的 / 刚才为什么那么选), 损友 (roast), 解说员 (commentator) and 教练 (coach); inside a live conversation the persona pill in the header is a select, so you can switch the friend's mood mid-chat (`sidecar.setPersona`).
- **提问 / 搭话 / 提示** — a screen line carries an `intent`: `ask` (a question about the screen, shown with a 提问 chip), `note` (a natural line) or `hint` (a tip when you look stuck, 提示 chip). The model decides; nothing is hard-coded per game. Pacing keeps it from turning into an interrogation: the prompt is told how many of the last three lines were already questions (`countRecentAsks`), so after two it must make a statement or hint (or skip), and after one it only asks again on a different subject.
- **收尾记分卡** — ending a session generates a recap with highlights and one piece of advice.
- **让它重说一遍** — under the latest reply (live sessions) a “不满意？让它重说一遍” button calls `sidecar.regenerateLastReply`: it removes what the agent said after your last message and asks the model again, so the new reply replaces the old one (voice reads the new one out).
- **改标题** — the title of a conversation in the session header is clickable (inline input + 保存/取消, `sidecar.renameSession`, ≤40 chars).
- **用量预算细化** — the screen-look budget has two halves now: the 120-looks-per-hour count (`LOOK_BUDGET_PER_HOUR`) and an **estimated-spend cap** (`LOOK_BUDGET_USD_PER_HOUR` = $0.30/h, `convex/lookBudget.ts`): `look` asks `usage.lookSpendInternal` for the estimated LLM cost of the user's looks in the rolling hour (`lookSpendInHour` in `convex/usageMath.ts`) and pulls the brake when either is reached — a look with a web-search rewrite costs several times a plain one. TTS is priced too (`TTS_PRICING` = $0.015 / 1,000 chars, estimate): each totals block now carries `estTtsCostUsd` + `estTotalUsd` (LLM + speech); the personal center shows 「估算费用（模型 + 朗读）」 with the split, the budget card shows looks *and* ≈$ spent against the $ cap, and the footnote lists the TTS rate. Speech-to-text stays counted-not-priced.
- **错误日志** — a failed LLM call or a crashed page should not vanish. `errorEvents` table (`source` client/server, `where`, `message`, `at`; 30-day retention, purged daily by `cleanup.purgeOldErrors`). The frontend's global `error` / `unhandledrejection` listeners in `AppShell` report once a minute per message to `errors.reportClient` (rate-limited via the `errorReports` bucket, message truncated to 500 chars, attached to the user only if the caller may access that user). The server actions book their failures through `reportServerError` (`convex/errorTrack.ts`): `ai.greet`, `ai.reactToSnapshot`, `ai.replyToUser`, `ai.summarizeSession`, `proactive.deliverTopic`, `proactive.suggestNow`, `proactive.gameChatTick`, `proactive.tick`. The personal center's 「最近出错」 card lists the user's own errors from the last 7 days (owner-only, `errors.recent`).
- **主动调度** — `convex/engagement.ts` selects users by their next eligible proactive time rather than scanning only the first 100 accounts, and atomically claims an opportunity before calling the model, so the regular cron, game-chat cron and a manual request do not duplicate each other. `api.engagement.heartbeat` provides throttled presence without requiring a device to stay selected in the UI.
- **CI** — `.github/workflows/ci.yml`: on every push to `main` and every PR, `npm ci` + `npm run build` (typecheck + vite build) + `npm test` on Node 24 (Electron's binary download is skipped); a manual `workflow_dispatch` run also executes `npm run e2e` against the deployed site.
- **搜索说过的话** — the landing page has a search box under 「最近的对话」 that looks across every conversation of the user (`sidecar.searchAllRemarks`: newest 20 sessions × latest 120 lines each, case-insensitive **substring** match, max 30 hits, error rows skipped, only the user's own sessions); click a hit to open that conversation. Inside a conversation the same box searches that session (`sidecar.findRemarks`), live or ended. Both use a substring scan rather than the Convex search index — a live check showed the index didn't match Chinese sub-terms (「苹果」 found nothing in 「…超级大苹果」).
- **删掉一场对话 / 清空全部数据** — deletion is resumable, not a capped single transaction. `convex/cleanupTasks.ts` stores bounded checkpoints in `cleanupJobs`, removes large conversations and account data in batches, and resumes stalled jobs from a recurring cron path. Clearing all data covers the account's sessions, remarks, screenshots/files, memories, topics, usage events and error events (tested past the old 200/500-row boundaries); the login identity is retained.
- **首页也能看到它刚说的话** — proactive check-ins land in the live conversation even while you sit on the home page; a card there shows the newest line the friend said (`sidecar.latestRemark`, skipping user lines, errors and scorecards) with a “回它一句 →” button that jumps straight into the chat, and a new line raises the background title/notification too.
- **通知与未读** — when a reply lands while the tab is in the background, the tab title shows the unread count (“（1）Close friend”) and, if the browser allows notifications, a system notification appears; switching back to the tab clears it. Returning users get a dismissible “三步开始” card on the home page. The sign-in gate also has a “先不登录，试用一下” link that uses the device-local sign-in.
- **i18n (中文 / English)** — the header has a language toggle (`中文` / `EN`, `src/lib/i18n.ts` `LanguageToggle` in `src/App.tsx`). Chinese source text doubles as the dictionary key: `t("老友")` returns `老友` in zh and `Buddy` in en, with `{0}` / `{1}` placeholder slots; a missing English entry falls back to Chinese so a gap can never break the UI. Switching stores the choice in `localStorage` (`sidecar_lang`), calls `users.setLang` so the user row carries `lang`, updates `<html lang>` and reloads once so module-level labels (personas, voice catalog, cadence labels) are re-evaluated. Formatting follows the language (`toLocaleString(langTag())`, `document.title`), and known server error phrases are rewritten for English (`localizeServerError`: “操作太频繁了，5 秒后再试” → “Too fast — try again in 5s”). On the server, `convex/lang.ts` `withLanguage()` appends an English-reply directive to the persona prompts when the user's `lang` is `en` (chat, screen looks, proactive check-ins, follow-ups, recaps), so **its spoken replies follow the interface language too** — memories stay in whatever language they were extracted in. ~320 dictionary entries cover every visible string. **The voice follows the language as well**: `ttsVoiceFor(lang, prefs)` (`src/lib/voice.ts`) sends `language: "english"` with an English-native voice when the UI is English (Selena by default; a Chinese-only saved choice is swapped for it), and the saved voice + its text language in Chinese; the browser-voice fallback and the VoicePicker list follow the language too. **The Electron shell follows it too**: `electron/shell-i18n.cjs` holds the tray menu / tooltip / notification / window-title strings in zh and en, and the renderer reports its language over IPC (`sidecarDesktop.setLang(lang)` → `sidecar:lang`), after which the main process rebuilds the tray menu and tooltip.
- **个人中心 · 用量** — the header's “个人中心” pill (or the avatar) opens a personal page: account line (WorkOS account or device mode, joined date, timezone) and usage from the `usageEvents` table — estimated model cost + LLM calls + input/output tokens for the last hour / today (the local day) / last 7 days, the hourly screen-look budget (`looksLastHour` / 120), a per-kind breakdown for the week (聊天回复 / 看屏幕 / 主动搭话 / 开场白 / 收尾小结 / 语音朗读 / 语音识别 / 联网搜索) and the 12 most recent calls. One row per billable call is written by the LLM call sites (`convex/usageTrack.ts` `trackUsage`), `tts.speak` (only non-cached syntheses, by characters), `voice.streamingToken` / `voice.listen` (STT) and web searches; the OpenAI-compatible provider runs with `includeUsage: true` so streamed replies report tokens too. Cost is an estimate from the token pricing in `convex/usageMath.ts` (`LLM_PRICING`); AssemblyAI / Firecrawl usage is counted, not priced. Only the owner of the row can read `usage.summary`; events older than 90 days are purged daily (`cleanup.purgeOldUsage`). The UI is Chinese-only (not i18n'd).
- **主页演示** — the home page (and the sign-in gate) shows a scripted evening: a game on screen, the friend noticing it, a proactive check-in about an exam it remembered, and a web-backed answer. It is built from the same bubbles and chips as the real feed, replays in order when it scrolls into view, and has a “再看一遍” button (`src/App.tsx` DemoShowcase).

- **🔎 准确的共享范围 + 独立大图** — “共享整个屏幕” requests `displaySurface: "monitor"`, excludes the current tab and the native switch-to-tab control; “选择窗口” still allows one app. The actual track's `displaySurface` and native resolution are shown in the preview (`src/lib/screenShare.ts`), with a clear distinction between a monitor/whole desktop and a browser tab/window; unsupported constraint options fall back to the regular picker without reopening a denied permission prompt. Whole-screen capture includes every **visible** window, Close friend itself included, and cannot see through an overlapping window — switch to the game (or share just that window). Enlarged screenshots use a **native `<dialog>` in the browser's top layer** (`ScreenshotDialog`), not a fixed div inside a transformed chat card, so a live incoming screenshot cannot overlap or cover the open one. It has Esc/light-dismiss (with a pointer fallback), native focus return, a visible close button, a body-portal + minimal-focus fallback, and contained backdrop scrolling.

### Trial privacy and account boundaries

The no-registration device trial is a convenience for trying Close friend, not a formal private account. Its sessions, memories and screenshots are stored in the Convex deployment, and microphone/screen/AI workloads are sent to the configured third-party providers where relevant. The sign-in gate now says so explicitly; it no longer claims data stays only on the device. Use WorkOS login for the actual account-backed workflow and cross-device continuity.

**WorkOS session storage** — the frontend intentionally uses AuthKit's supported public-client flow (`devMode={true}`). Here, the SDK keeps and rotates refresh tokens in browser localStorage; that option selects token storage, **not a fake or mock login**. The earlier cookie-mode renewal did not supply a usable refresh credential in this integration. Browser scripts can read localStorage tokens, unlike an HttpOnly cookie, so XSS protection remains important. Passwords are not stored in this browser key, and WorkOS still performs sign-in while Convex still verifies the signed identity and data ownership. Token lifetime and revocation behavior are not bypassed. A first-party HttpOnly session remains a possible later hardening step.


## Stack

| Piece | Where |
| --- | --- |
| Backend: database, queries, mutations, actions, file storage, scheduler, cron, HTTP actions | **Convex** (`convex/`) |
| Conversation history | the `remarks` table is the single source of truth — every model call gets the recent remarks + memory directly (no agent component) |
| Rate limits on paid endpoints | `@convex-dev/rate-limiter` (`convex/rates.ts`) |
| Realtime speech-to-text (streaming WS + one-shot) | **AssemblyAI** (`convex/voice.ts`, `src/ui/VoiceChatPanel.tsx`) |
| Text-to-speech spoken replies (cached) | **AssemblyAI TTS** (`convex/tts.ts`, `convex/ttsStore.ts`) + browser speech synthesis fallback |
| Web search for chat + proactive topics | **Firecrawl** (`convex/web.ts`) |
| Long-term memory (profile + writes) | **Supermemory** (`convex/supermemory.ts`) |
| Chat + vision model | Any OpenAI-compatible endpoint (`convex/llm.ts`), e.g. Nebius Token Factory |
| User accounts and sign-in | **WorkOS AuthKit** (`convex/auth.config.ts`, `src/main.tsx`, `@convex-dev/workos`) |

OAuth `/callback` must survive application startup until AuthKit has exchanged its code. Session-route canonicalization therefore skips that exact route; completion and error handling still apply the normal home-URL cleanup afterward. `src/ui/AppShell.test.tsx` covers the initialization-order regression under React StrictMode.

Real WorkOS sign-in was verified locally and on the deployed site, including the actual client-side code exchange and arrival at the chat / account UI—not just a redirect. Private deployment credentials are kept out of the repository and are not printed in the documentation.
| Frontend | React 19 + Vite + Tailwind v4 (`src/App.tsx`), served by Convex HTTP actions (`convex/http.ts`, `convex/site.ts`) |
| Desktop shell | **Electron** tray app loading the same web app (`electron/main.cjs`, `electron/preload.cjs`) |
| Tests | vitest + convex-test (`npm test`) |

### Convex features used

schema, tables, indexes, queries, mutations, actions, HTTP actions, file storage, scheduled functions (`ctx.scheduler`), crons, realtime queries (`useQuery`), and the rate-limiter component. Search over what was said is a plain substring scan (`findRemarks` / `searchAllRemarks`) — Convex's full-text search index didn't match Chinese sub-terms.

## Repository layout

```
convex/
  schema.ts          users, sessions, snapshots, remarks, memories, topics, siteFiles,
                     ttsClips, usageEvents, errorEvents, cleanupJobs
  sessions.ts        session lifecycle (start / ensure / end), persona + title, deleteSession,
                     clearMyData, session lists
  remarks.ts         the conversation log (add / update / delete remarks), regenerateLastReply,
                     latestRemark, listRemarks, substring search (findRemarks / searchAllRemarks)
  snapshots.ts       screenshots, activity labels, the per-hour look count, listSnapshots
  frameTimeline.ts  bounded chronological screen phases used by chat and proactive prompts
  memories.ts        memories from chat or by hand: save / list / edit / forget
  topics.ts          follow-up topics queued for the proactive cron
  sidecar.ts         the two public entry actions (look, ask) + re-exports of the five
                     modules above (keeps api.sidecar.* stable)
  ai.ts              personas; greet / reactToSnapshot / replyToUser / summarizeSession
  proactive.ts       topic generation, follow-up delivery, idle game chat, cron tick
  context.ts        shared local/Supermemory recall, recent chat and screen context
  engagement.ts     proactive due-user query, presence heartbeat, atomic generation claim
  web.ts             Firecrawl search action
  supermemory.ts     Supermemory profile / remember / search / forget actions
  memoryText.ts      pure helpers merging memory + semantic hits (unit tested)
  memorySync.ts      after an edit: forget old wording in Supermemory, store the new one
  lang.ts            English-reply directive for the model when the user's lang is en
  crons.ts           proactive (30 min) + game chat (5 min) + hourly screenshot purge +
                     daily usage / error purge
  cleanupTasks.ts   resumable bounded cleanup of conversations and account-owned records
  cleanup.ts         purge old screenshots (24 h), usage rows (90 d), error rows (30 d)
  quiet.ts           quiet-hours pure helpers (local time, window, ms until end)
  voice.ts           AssemblyAI streaming token + one-shot transcription
  tts.ts             AssemblyAI text-to-speech action (voice/language, wav, cached)
  ttsStore.ts        ttsClips cache table helpers
  usage.ts           usageEvents record + owner-only summary + look spend
  usageMath.ts       pure pricing / window helpers for the usage page (unit tested)
  usageTrack.ts      books LLM / TTS / STT tokens from the actions
  lookBudget.ts      screen-look budget constants (120 looks + $0.30 estimated per hour)
  errors.ts          client error reports + server error log (owner-only recent)
  errorTrack.ts      books failures from the actions' catch blocks
  network.ts        shared bounded fetch deadlines and abort-signal propagation
  parse.ts           tolerant parsing of model JSON output incl. focus boxes + streaming helpers (unit tested)
  auth.config.ts     WorkOS AuthKit JWT validation
  authz.ts           ownership checks for WorkOS accounts
  users.ts           sign-in (WorkOS identity or device nickname), proactive / quiet-hour / lang settings
  rates.ts           named rate limits (per caller + global budgets) and helpers
  http.ts, site.ts   serve the built frontend from *.convex.site (incl. /callback and /s/:sessionId)
  convex.config.ts   rate-limiter component + declared env vars
src/
  App.tsx            root: WorkOS AuthKit or device-mode flow
  main.tsx           ConvexProviderWithAuthKit + AuthKitProvider; replaces /callback
                       with / after AuthKit successfully consumes the login result
  index.css          design system
  ui/
    Auth.tsx           gate hero, device sign-in, WorkOS sign-in
    AppShell.tsx       header (language toggle, proactive menu, nickname, account), toast,
                       view switching, global error reporting
    Landing.tsx        home: greeting, latest proactive line, onboarding, persona picker,
                       start actions, demo, cross-conversation search, recent conversations
    SessionView.tsx    conversation screen frame: title, persona select, proactive trigger,
                       end session
    Feed.tsx           the feed: remarks, in-session search, sentence-by-sentence speech
    Remark.tsx         a remark: focus ring, screenshot thumbnail/lightbox, chips
    TalkPanel.tsx      hold-to-talk + typed message box
    VoiceChatPanel.tsx realtime voice: mic → 16 kHz PCM → AssemblyAI WS → ask
    VoicePicker.tsx    speaking voice: engine, voice, style, preview
    ScreenPanel.tsx    share screen / capture cadence / pause / budget notice
    MemoriesPanel.tsx  “what it remembers about you”
    ProfileView.tsx    account + usage + look budget + recent errors
    DemoShowcase.tsx   scripted landing-page demo
    ProactiveMenu.tsx  proactive check-in settings (on/off, cadence, quiet hours)
    common.tsx         helpers (errors, media query, clock, notifications) + icon/orb set
    personas.ts        persona definitions, cadence options, feature chips
  lib/
    speech.ts          speech queue, barge-in, TTS / browser voice playback, self-echo
    voice.ts           voice style/engine prefs + AssemblyAI voice catalog + ttsVoiceFor (unit tested)
    i18n.ts            t(), zh/en dictionary, server-error localization (unit tested)
    speak.ts           sentence splitting + sentencePrefix for streaming speech (unit tested)
    echo.ts            self-echo detection for open-mic voice chat (unit tested)
    screenShare.ts     actual capture source + monitor picker options (unit tested)
    utterance.ts       short-pause turn aggregation + lone-filler filtering (unit tested)
    frames.ts          screen fingerprint / change trigger / stuck recheck (unit tested)
    audio.ts           mic audio downsampling to 16 kHz PCM (unit tested)
    authRedirect.ts    normalize the completed WorkOS callback to / (unit tested)
    desktop.ts         Electron preload bridge types/helpers
electron/
  main.cjs           tray, global hotkey, desktopCapturer screen capture, pointer overlay
  preload.cjs        window.sidecarDesktop bridge (capture, hotkey captures, point, lang, unread)
  overlay.html       transparent click-through window that draws the ring + caption
  overlay-preload.cjs  exposes the pointer:show channel to overlay.html
  shell-i18n.cjs     tray / notification / title strings in zh and en
e2e/
  run.cjs            headless-Chrome checks: gate/i18n, voice pause aggregation,
                     monitor capture and the --lightbox arriving-frame modal regression
scripts/
  publish-site.mjs   upload dist/ to Convex storage so the live URL updates
  live-checks/       checks against the deployed backend (npm run verify:live / verify:live:all):
                     chat + usage + errors, screen look + memory + search, game-chat cron
hackathon.md         Build Break build log
```

## Configuration (environment variables)

Set these on the Convex deployment (dashboard → Settings → Environment Variables, or `npx convex env set NAME value`):

| Name | What it is |
| --- | --- |
| `OPENAI_API_KEY` | API key for any OpenAI-compatible chat completions endpoint |
| `OPENAI_BASE_URL` | Base URL of that endpoint (e.g. `https://api.tokenfactory.nebius.com/v1`) |
| `OPENAI_MODEL` | Vision-capable model id on that endpoint |
| `ASSEMBLYAI_API_KEY` | AssemblyAI key for realtime streaming + one-shot transcription |
| `FIRECRAWL_API_KEY` | Firecrawl key for `/v2/search` |
| `SUPERMEMORY_API_KEY` | Supermemory key (optional — the app falls back to local memories without it) |
| `WORKOS_CLIENT_ID` | WorkOS AuthKit client id — validates sign-in tokens (`convex/auth.config.ts`) |
| `WORKOS_API_KEY` | WorkOS API key — used by the Convex CLI to configure redirect URIs / CORS from `convex.json` |

`.env.local` is where the Convex CLI writes `CONVEX_DEPLOYMENT`, `VITE_CONVEX_URL` and `VITE_CONVEX_SITE_URL`; the Vite build also reads `VITE_WORKOS_CLIENT_ID` and `VITE_WORKOS_REDIRECT_URI` from it to turn on the WorkOS sign-in gate. It is git-ignored.

## Sign-in modes

- **WorkOS AuthKit** (when `VITE_WORKOS_CLIENT_ID` is set at build time): the gate shows a “使用 WorkOS 登录” button that redirects to the hosted AuthKit login; Convex validates the JWT (`convex/auth.config.ts`), `users.loginWithWorkos` creates/matches a user row keyed by the WorkOS user id, and `users.me` returns it. The nickname comes from the AuthKit profile (full name, else the email local part, else “朋友”); an account left with the placeholder is upgraded on the next load, and clicking the name in the header lets you rename yourself (`users.setNickname`). Sign out is in the header.
- **Device nickname** (fallback when WorkOS is not configured): the original “我该怎么称呼你？” form, stored per browser via localStorage + `users.login`.

A user created through WorkOS owns their data: `convex/authz.ts` only lets that signed-in identity read or change their memories, sessions, remarks, screenshots and settings (device-mode rows have no `workosId` and stay open).

## Rate limits

`convex/rates.ts` uses the `@convex-dev/rate-limiter` component to cap the endpoints that cost money or call a third party. Each caller gets a token-bucket keyed by their WorkOS identity (or user / device id), and a shared `*Global` bucket caps total spend:

| Limit | Applied to | Burst / refill |
| --- | --- | --- |
| `ask` + `llmGlobal` | chat turns (`sidecar.ask`) | 6 burst, 20 / min per user; 30 / 90 per min globally |
| `look` + `llmGlobal` | screenshot remarks (`sidecar.look`) | 6 burst, 15 / min per user |
| `suggest` + `llmGlobal` | “让它找个话题” (`proactive.suggestNow`) | 2 burst, 6 / min per user |
| `tts` + `ttsGlobal` | uncached spoken lines (`tts.speak`) | 20 burst, 90 / min per caller |
| `voiceToken`, `transcribe` + `assemblyGlobal` | realtime voice token, push-to-talk transcription | 4 burst each; 20 / 60 per min globally |
| `uploads` + `uploadsGlobal` | upload URLs (`sidecar.generateUploadUrl`) | 20 burst, 60 / min per caller |
| `logins` | device sign-in and WorkOS account claim | 5 burst, 10 / min per device / account |
| `sessions` | opening a new conversation (`ensureSession`, `startSession`) | 4 burst, 10 / min per user |

When a bucket is spent the call throws `操作太频繁了，N 秒后再试` and the UI shows that in its toast (a limited `tts.speak` falls back to the browser voice). TTS cache hits do not consume tokens.

## Develop locally

```sh
npm install
npm run dev          # convex dev + vite (opens the app)
```

Or with a cloud deployment already configured in `.env.local`:

```sh
npx vite             # http://127.0.0.1:5173
```

## Deploy

Backend:

```sh
npx convex deploy --yes
```

Frontend (served at `https://<deployment>.convex.site`):

```sh
npm run build
CONVEX_DEPLOY_KEY=... npm run publish-site
```

`publish-site` replaces what the public site serves, so the site file functions are internal — the script authenticates over the Convex HTTP API with `CONVEX_DEPLOY_KEY` (dashboard → Settings → Deploy keys). Without a key it exits with a hint instead of uploading.

## Tests

```sh
npm test             # vitest run: convex (convex-test) + frontend (jsdom)
```

- `convex/*.test.ts` — schema/query/mutation logic on the in-memory Convex backend (users, WorkOS identity mapping, memories dedupe, topics, sessions, remarks, deleteSession cleanup, site files, TTS cache) plus the model-output parsers.
- `src/lib/*.test.ts` — voice preference storage/migration, 16 kHz audio downsampling, voice catalogs.

End-to-end (headless Chrome via `puppeteer-core`; set `CHROME_PATH` if Chrome is not in a default location):

```sh
npm run e2e          # live site: sign-in gate, demo, 中文 ↔ English toggle, zero console errors
npm run e2e:full     # + device-mode flow on a local vite server (nickname sign-in → chat → send a message → reply)
```

- `e2e/run.cjs` — `--url <url>` targets another deployment, `--keep` keeps screenshots in `e2e/.out` (gitignored), `--headed` shows the browser. `e2e:full` spends a few model tokens on the reply it waits for and leaves an “E2E” device user with one conversation in the deployment (delete it from the app if you care).

- `npm run e2e:lightbox` adds two deterministic snapshots through the live backend, opens one, then inserts the other while it is open and verifies a single centered native dialog. It needs `CONVEX_DEPLOY_KEY`, runs against a generated throwaway device user and deletes the conversation.

Live checks against the deployed backend (need `CONVEX_DEPLOY_KEY` and network; they create a throwaway device user and delete their sessions):

```sh
npm run verify:live       # chat round-trip + usage summary + error log, then screen look + memory + search (~2 min)
npm run verify:live:all   # + the idle game-chat cron check (waits ~12 minutes for the idle rule)
```

CI: `.github/workflows/ci.yml` runs typecheck + build + `npm test` on push / PR, and (on a manual dispatch) `npm run e2e` against the live site.

## Desktop app (Electron)

```sh
npm run electron         # loads the live convex.site app
npm run electron:dev     # loads http://127.0.0.1:5173 (run `npx vite` first)
npm run electron:smoke   # load + capture one frame + exit
npm run electron:dist    # build a portable Windows exe into release/   # (win-unpacked/ + portable exe; electron-builder compresses with 7za -mx=9, takes several minutes)
```

- Tray icon: show/hide, “让它看一眼屏幕”, open web version, **开机自动启动** (login item, starts with `--hidden` straight into the tray), quit; closing the window keeps it in the tray. The tray menu, tooltip, notifications and window title are localized: `electron/shell-i18n.cjs` has zh/en strings and the renderer sends its interface language over IPC (`window.sidecarDesktop.setLang` → `sidecar:lang`), rebuilding the tray menu on the fly.
- Global hotkeys: `Ctrl+Shift+Space` captures the primary screen (via `desktopCapturer`, no browser picker) and sends it to the agent; `Ctrl+Shift+M` toggles the window.
- Pointing: when a spoken screen remark has a focus box, the main process shows a click-through transparent window over the primary display with a ring + the remark caption (fades after ~3.5 s). The ring takes the persona's colour (老友 violet, 损友 rose, 解说员 sky, 教练 green). `npm run electron:smoke` covers capture; `electron.exe . --smoke-point` checks the overlay draws pixels. The tray tooltip shows “N 条未读” while replies land in the background (`window.sidecarDesktop.setUnread`).
- In Electron the ScreenPanel detects `window.sidecarDesktop` and shows a 桌面模式 badge; the auto cadence works without sharing first.

## Build Break log

See [`hackathon.md`](./hackathon.md) for the evidence-based build log.
