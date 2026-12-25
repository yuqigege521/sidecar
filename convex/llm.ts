import { env } from "./_generated/server";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { fetchWithDeadline } from "./network";

/**
 * Shared chat model factory: any OpenAI-compatible endpoint (for example
 * Nebius Token Factory) configured through deployment env vars.
 */
export function getChatModel() {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "还没有配置模型：请给 Convex 部署设置 OPENAI_API_KEY（以及可选的 OPENAI_BASE_URL、OPENAI_MODEL）。",
    );
  }
  const baseURL =
    env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1";
  const modelId = env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
  const provider = createOpenAICompatible({
    name: "openai-compatible",
    baseURL,
    apiKey,
    // Ask the provider to report token usage on streamed responses too
    // (stream_options.include_usage), so chat replies show up in the
    // personal-center usage page like every other call.
    includeUsage: true,
    fetch: fetchWithDeadline,
  });
  return provider.chatModel(modelId);
}

export function getModelId(): string {
  return env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export { tryParseJson } from "./parse";

