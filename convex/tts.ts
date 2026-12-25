"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, env } from "./_generated/server";
import { callerKey, rateLimit } from "./rates";
import { assertCanAccessUserFromAction } from "./authz";
import { trackUsage } from "./usageTrack";

const TTS_URL = "https://tts.us.assemblyai.com/v1/speech";

async function errorText(response: Response): Promise<string> {
  const raw = await response.text();
  try {
    const parsed = JSON.parse(raw) as { message?: string; error?: string };
    return parsed.message ?? parsed.error ?? raw.slice(0, 200);
  } catch {
    return raw.slice(0, 200);
  }
}

/**
 * Synthesize speech with AssemblyAI Text-to-Speech and return a playable URL.
 * Audio is stored in Convex file storage; repeated text + voice pairs come
 * from the cache so nothing is billed twice.
 */
import { fetchWithDeadline } from "./network";

export const speak = action({
  args: {
    text: v.string(),
    voiceId: v.optional(v.string()),
    language: v.optional(v.string()),
    // Whose usage row the synthesized characters are booked to (optional so
    // older clients keep working).
    userId: v.optional(v.id("users")),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ url: string | null; cached: boolean; voiceId: string }> => {
    const apiKey = env.ASSEMBLYAI_API_KEY;
    if (!apiKey) throw new Error("ASSEMBLYAI_NOT_CONFIGURED");
    if (args.userId) await assertCanAccessUserFromAction(ctx, args.userId);
    const text = args.text.trim().slice(0, 900);
    if (!text) throw new Error("没有可朗读的文字");
    const voiceId = (args.voiceId ?? "aai-hongbin").trim() || "aai-hongbin";
    const language = (args.language ?? "chinese").trim() || "chinese";
    const key = `${voiceId}|${language}|${text}`;

    const cached = await ctx.runQuery(internal.ttsStore.getClip, { key });
    if (cached) {
      const url = await ctx.storage.getUrl(cached.storageId);
      if (url) return { url, cached: true, voiceId };
    }

    // Only lines that actually call AssemblyAI count against the limits.
    await rateLimit(ctx, "tts", await callerKey(ctx));
    await rateLimit(ctx, "ttsGlobal");

    const response = await fetchWithDeadline(TTS_URL, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        text,
        voice_id: voiceId,
        language,
        container: "wav",
      }),
    });
    if (!response.ok) {
      throw new Error(
        `AssemblyAI TTS ${response.status}: ${await errorText(response)}`,
      );
    }
    const contentType = response.headers.get("content-type") ?? "audio/wav";
    const bytes = new Uint8Array(await response.arrayBuffer());
    const storageId = await ctx.storage.store(
      new Blob([bytes], { type: contentType }),
    );
    await ctx.runMutation(internal.ttsStore.saveClip, { key, storageId });
    // Only lines that actually went to AssemblyAI count (cache hits are free).
    await trackUsage(ctx, { userId: args.userId, kind: "tts", chars: text.length });
    const url = await ctx.storage.getUrl(storageId);
    return { url, cached: false, voiceId };
  },
});
