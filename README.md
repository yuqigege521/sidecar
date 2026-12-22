# Sidecar 旁白

一个用**语音**陪你聊天的 AI 搭子：看得见你分享的屏幕，记得你说过的事，还会主动回来找你搭话。

Built for **Build Break** (https://buildbreak.sh) with **Convex**, **AssemblyAI**, **Firecrawl** and **Supermemory**.

## Live app

- App: https://outgoing-mouse-31.convex.site — the app opens straight from Convex HTTP actions.

| Login | Landing | Session |
| --- | --- | --- |
| ![login](docs/screenshots/login.png) | ![landing](docs/screenshots/landing.png) | ![session](docs/screenshots/session.png) |

| Mobile landing | Mobile session |
| --- | --- |
| ![mobile landing](docs/screenshots/mobile-landing.png) | ![mobile session](docs/screenshots/mobile-session.png) |

## What it does

- **🎙 语音对话** — press “开始语音对话” and just talk. Your mic is streamed (16 kHz PCM) to AssemblyAI’s real-time streaming WebSocket through a short-lived token minted on the server. Every finished sentence goes to the agent, which replies out loud — by default through **AssemblyAI Text-to-Speech** (`convex/tts.ts`, cached in Convex file storage), with the browser’s speech synthesis as a fallback. The voice pill in the chat header lets you pick the engine, a voice (8 AssemblyAI voices incl. Mandarin Hongbin and Cantonese Hei-tung, or any browser voice) and a delivery style (自然 / 低沉 / 清亮 / 连珠炮). Start talking while it speaks and it stops (barge-in).
- **🖥 屏幕感知** — share a screen (or one window / tab) with the browser picker. The client grabs the first frame immediately, then keeps capturing every 5 s or 15 s depending on the cadence you pick (or stays silent). “让它看一眼” grabs one on demand. Each capture is stored in Convex file storage and commented on by the vision model; the latest screenshots also travel with your next chat messages.
- **🧠 长期记忆** — after every exchange the model extracts facts, preferences and events about you. They are saved to a Convex `memories` table (shown in the “它记得的你” panel, deletable one by one) and to Supermemory (namespace = your user) for profile + semantic recall on later turns.
- **🌐 联网搜索** — when a reply needs fresh information the model asks for a web search, Firecrawl searches, and the answer is rewritten from the results (marked `#联网`).
- **✨ 主动搭话** — if you mention something that resolves later (“驾照考试在下个月”), it schedules a follow-up and comes back to ask how it went. A 30-minute cron looks for something to bring up for users with proactive check-ins on, using memories + optional web search. There is also a manual “让它找个话题” button.
- **人格** — 老友 (default, anything-goes companion), 损友 (roast), 解说员 (commentator) and 教练 (coach).
- **收尾记分卡** — ending a session generates a recap with highlights and one piece of advice.

## Stack

| Piece | Where |
| --- | --- |
| Backend: database, queries, mutations, actions, file storage, scheduler, cron, HTTP actions | **Convex** (`convex/`) |
| Agent threads + conversation history | `@convex-dev/agent` (`convex/ai.ts`) |
| Realtime speech-to-text (streaming WS + one-shot) | **AssemblyAI** (`convex/voice.ts`, `src/App.tsx`) |
| Text-to-speech spoken replies (cached) | **AssemblyAI TTS** (`convex/tts.ts`, `convex/ttsStore.ts`) + browser speech synthesis fallback |
| Web search for chat + proactive topics | **Firecrawl** (`convex/web.ts`) |
| Long-term memory (profile + writes) | **Supermemory** (`convex/supermemory.ts`) |
| Chat + vision model | Any OpenAI-compatible endpoint (`convex/llm.ts`), e.g. Nebius Token Factory |
| Frontend | React 19 + Vite + Tailwind v4 (`src/App.tsx`), served by Convex HTTP actions (`convex/http.ts`, `convex/site.ts`) |

### Convex features used

schema, tables, indexes, queries, mutations, actions, HTTP actions, file storage, scheduled functions (`ctx.scheduler`), crons, full-text search (`remarks.search_text`), realtime queries (`useQuery`), and the agent component.

## Repository layout

```
convex/
  schema.ts          users, sessions, snapshots, remarks, memories, topics, siteFiles
  users.ts           device-based sign-in, proactive settings
  sidecar.ts         sessions, uploads, remarks, memories, topics, search
  ai.ts              personas; greet / reactToSnapshot / replyToUser / summarizeSession
  web.ts             Firecrawl search action
  supermemory.ts     Supermemory profile / remember / search actions
  proactive.ts       topic generation, follow-up delivery, cron tick
  crons.ts           proactive check-ins every 30 minutes
  voice.ts           AssemblyAI streaming token + one-shot transcription
  tts.ts             AssemblyAI text-to-speech action (voice/language, wav, cached)
  ttsStore.ts        ttsClips cache table helpers
  http.ts, site.ts   serve the built frontend from *.convex.site
  convex.config.ts   agent component + declared env vars
src/
  App.tsx            login, landing, voice/chat/screen panels, memories
  index.css          design system
scripts/
  publish-site.mjs   upload dist/ to Convex storage so the live URL updates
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

`.env.local` is where the Convex CLI writes `CONVEX_DEPLOYMENT`, `VITE_CONVEX_URL` and `VITE_CONVEX_SITE_URL`. It is git-ignored.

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
npm run publish-site
```

## Build Break log

See [`hackathon.md`](./hackathon.md) for the evidence-based build log.
