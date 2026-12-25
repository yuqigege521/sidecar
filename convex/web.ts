"use node";

import { v } from "convex/values";
import { internalAction, env } from "./_generated/server";

export type WebResult = {
  title: string;
  url: string;
  snippet: string;
};

/**
 * Firecrawl web search: used both when the chat model asks for fresh
 * information and when the proactive layer looks for something to talk about.
 */
import { fetchWithDeadline } from "./network";

export const search = internalAction({
  args: { query: v.string(), limit: v.optional(v.number()) },
  handler: async (_ctx, args): Promise<{ results: WebResult[] }> => {
    const apiKey = env.FIRECRAWL_API_KEY?.trim();
    if (!apiKey) throw new Error("FIRECRAWL_NOT_CONFIGURED");
    const query = args.query.trim();
    if (!query) return { results: [] };
    const response = await fetchWithDeadline("https://api.firecrawl.dev/v2/search", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        query: query.slice(0, 500),
        limit: Math.max(1, Math.min(args.limit ?? 5, 8)),
      }),
    });
    if (!response.ok) {
      throw new Error(
        `Firecrawl ${response.status}: ${(await response.text()).slice(0, 200)}`,
      );
    }
    const data = (await response.json()) as {
      data?: {
        web?: Array<{
          title?: string;
          url?: string;
          description?: string;
          snippet?: string;
          markdown?: string;
        }>;
      };
    };
    const web = data.data?.web ?? [];
    const results: WebResult[] = web
      .map((item) => ({
        title: (item.title ?? "").trim(),
        url: (item.url ?? "").trim(),
        snippet: (item.description ?? item.snippet ?? item.markdown ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 400),
      }))
      .filter((item) => item.url || item.title)
      .slice(0, 6);
    return { results };
  },
});
