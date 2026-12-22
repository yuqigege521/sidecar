import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/**
 * Shared chat model factory: any OpenAI-compatible endpoint (for example
 * Nebius Token Factory) configured through deployment env vars.
 */
export function getChatModel() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "还没有配置模型：请给 Convex 部署设置 OPENAI_API_KEY（以及可选的 OPENAI_BASE_URL、OPENAI_MODEL）。",
    );
  }
  const baseURL =
    process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1";
  const modelId = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
  const provider = createOpenAICompatible({
    name: "openai-compatible",
    baseURL,
    apiKey,
  });
  return provider.chatModel(modelId);
}

export function getModelId(): string {
  return process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Parse a JSON object out of model text, tolerating code fences and prose. */
export function tryParseJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  const candidates = [trimmed];
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }
  return null;
}
