"use node";

import { v } from "convex/values";
import { action, env } from "./_generated/server";
import { callerKey, rateLimit } from "./rates";
import { assertCanAccessUserFromAction } from "./authz";
import { trackUsage } from "./usageTrack";

import { fetchWithDeadline } from "./network";


const ASSEMBLYAI_BASE = "https://api.assemblyai.com/v2";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Mint a short-lived token so the browser can open a real-time streaming
 * (speech-to-text) WebSocket to AssemblyAI without ever seeing the API key.
 * Docs: temporary tokens, POST https://token.assemblyai.com/v1/token
 */
export const streamingToken = action({
  args: { userId: v.optional(v.id("users")) },
  handler: async (
    ctx,
    args,
  ): Promise<{ token: string; expiresInSeconds: number }> => {
    const apiKey = env.ASSEMBLYAI_API_KEY;
    if (!apiKey) {
      throw new Error("ASSEMBLYAI_NOT_CONFIGURED");
    }
    if (args.userId) await assertCanAccessUserFromAction(ctx, args.userId);
    await rateLimit(ctx, "voiceToken", await callerKey(ctx));
    await rateLimit(ctx, "assemblyGlobal");
    const response = await fetchWithDeadline("https://token.assemblyai.com/v1/token", {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({ product: "streaming", expires_in_seconds: 60 }),
    });
    if (!response.ok) {
      throw new Error(
        `AssemblyAI 临时 token 失败 (${response.status}): ${await response.text()}`,
      );
    }
    const data = (await response.json()) as {
      token?: string;
      expires_in_seconds?: number;
    };
    if (!data.token) throw new Error("AssemblyAI 没有返回 token");
    // One streaming session = one transcription usage event.
    await trackUsage(ctx, { userId: args.userId, kind: "stt" });
    return { token: data.token, expiresInSeconds: data.expires_in_seconds ?? 60 };
  },
});

/**
 * Push-to-talk transcription with AssemblyAI (one-shot clip).
 * The client uploads the recorded clip to Convex file storage, then calls this
 * action. Returns the recognized text so the client can send it to `ask`.
 */
export const listen = action({
  args: {
    storageId: v.id("_storage"),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args): Promise<{ text: string }> => {
    const apiKey = env.ASSEMBLYAI_API_KEY;
    if (!apiKey) {
      throw new Error("ASSEMBLYAI_NOT_CONFIGURED");
    }
    if (args.userId) await assertCanAccessUserFromAction(ctx, args.userId);
    await rateLimit(ctx, "transcribe", await callerKey(ctx));
    await rateLimit(ctx, "assemblyGlobal");
    const blob = await ctx.storage.get(args.storageId);
    if (!blob) throw new Error("找不到这段录音");
    const audio = Buffer.from(await blob.arrayBuffer());
    if (audio.byteLength === 0) throw new Error("这段录音是空的");
    // The clip was only uploaded so this action could read it.
    try {
      await ctx.storage.delete(args.storageId);
    } catch {
      // best-effort cleanup
    }

    const uploadResponse = await fetchWithDeadline(`${ASSEMBLYAI_BASE}/upload`, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/octet-stream",
      },
      body: audio,
    });
    if (!uploadResponse.ok) {
      throw new Error(
        `AssemblyAI 上传失败 (${uploadResponse.status}): ${await uploadResponse.text()}`,
      );
    }
    const { upload_url: uploadUrl } = (await uploadResponse.json()) as {
      upload_url: string;
    };

    const transcriptResponse = await fetchWithDeadline(`${ASSEMBLYAI_BASE}/transcript`, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        audio_url: uploadUrl,
        language_detection: true,
      }),
    });
    if (!transcriptResponse.ok) {
      throw new Error(
        `AssemblyAI 创建转写失败 (${transcriptResponse.status}): ${await transcriptResponse.text()}`,
      );
    }
    const created = (await transcriptResponse.json()) as { id: string };

    // Poll until the transcript is ready (usually a few seconds for a clip).
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      await sleep(1000);
      const poll = await fetchWithDeadline(`${ASSEMBLYAI_BASE}/transcript/${created.id}`, {
        headers: { authorization: apiKey },
      });
      if (!poll.ok) {
        throw new Error(
          `AssemblyAI 查询转写失败 (${poll.status}): ${await poll.text()}`,
        );
      }
      const transcript = (await poll.json()) as {
        status: string;
        text?: string;
        error?: string;
      };
      if (transcript.status === "completed") {
        const text = (transcript.text ?? "").trim();
        await trackUsage(ctx, {
          userId: args.userId,
          kind: "stt",
          chars: text.length,
        });
        return { text };
      }
      if (transcript.status === "error") {
        throw new Error(`AssemblyAI 转写失败：${transcript.error ?? "未知错误"}`);
      }
    }
    throw new Error("AssemblyAI 转写超时，再试一次吧");
  },
});
