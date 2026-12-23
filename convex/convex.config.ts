import { defineApp } from "convex/server";
import { v } from "convex/values";
import agent from "@convex-dev/agent/convex.config";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";

// Environment variables this app expects. Values are set on the deployment
// (dashboard or `npx convex env set`), never checked into the repo.
const app = defineApp({
  env: {
    // Any OpenAI-compatible chat completions endpoint with vision input.
    OPENAI_API_KEY: v.optional(v.string()),
    OPENAI_BASE_URL: v.optional(v.string()),
    OPENAI_MODEL: v.optional(v.string()),
    // Voice input (push-to-talk + realtime streaming) transcription.
    ASSEMBLYAI_API_KEY: v.optional(v.string()),
    // Web search for chat research and proactive topic material.
    FIRECRAWL_API_KEY: v.optional(v.string()),
    // Long-term user memory (profile + semantic search).
    SUPERMEMORY_API_KEY: v.optional(v.string()),
    // WorkOS AuthKit: client id used by auth.config.ts to validate sign-in tokens.
    WORKOS_CLIENT_ID: v.optional(v.string()),
  },
});

app.use(agent);
app.use(rateLimiter);

export default app;
