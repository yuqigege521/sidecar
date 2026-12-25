"use node";

import { v } from "convex/values";
import { internalAction, env } from "./_generated/server";

const BASE = "https://api.supermemory.ai";

function apiKey(): string | null {
  return env.SUPERMEMORY_API_KEY?.trim() || null;
}

async function call(path: string, body: unknown): Promise<unknown> {
  const key = apiKey();
  if (!key) throw new Error("SUPERMEMORY_NOT_CONFIGURED");
  const response = await fetchWithDeadline(`${BASE}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `Supermemory ${response.status}: ${(await response.text()).slice(0, 200)}`,
    );
  }
  return await response.json();
}

/**
 * Always-on context for a user: their Supermemory profile (static + dynamic
 * memories). Fails soft so the app still works without the key.
 */
import { fetchWithDeadline } from "./network";

export const profile = internalAction({
  args: { namespace: v.string() },
  handler: async (
    _ctx,
    args,
  ): Promise<{ configured: boolean; facts: string[] }> => {
    if (!apiKey()) return { configured: false, facts: [] };
    try {
      const data = (await call(
        `/ns/${encodeURIComponent(args.namespace)}/profile`,
        {},
      )) as {
        profile?: {
          static?: Array<{ memory?: string }>;
          dynamic?: Array<{ memory?: string }>;
        };
      };
      const facts = [
        ...(data.profile?.static ?? []),
        ...(data.profile?.dynamic ?? []),
      ]
        .map((item) => item.memory?.trim() ?? "")
        .filter(Boolean);
      return { configured: true, facts: facts.slice(0, 30) };
    } catch {
      return { configured: true, facts: [] };
    }
  },
});

/** Semantic search over a user's memories. Fails soft. */
export const search = internalAction({
  args: { namespace: v.string(), query: v.string() },
  handler: async (_ctx, args): Promise<{ facts: string[] }> => {
    if (!apiKey()) return { facts: [] };
    try {
      const data = (await call(
        `/ns/${encodeURIComponent(args.namespace)}/search`,
        { query: args.query, limit: 6, searchMode: "hybrid" },
      )) as {
        results?: Array<{ memory?: string; chunk?: string }>;
      };
      const facts = (data.results ?? [])
        .map((item) => (item.memory ?? item.chunk ?? "").trim())
        .filter(Boolean);
      return { facts };
    } catch {
      return { facts: [] };
    }
  },
});

/** Save one piece of durable memory about the user. Fails soft. */
export const remember = internalAction({
  args: {
    namespace: v.string(),
    content: v.string(),
    metadata: v.optional(v.record(v.string(), v.string())),
  },
  handler: async (
    _ctx,
    args,
  ): Promise<{ ok: boolean; id?: string }> => {
    if (!apiKey()) return { ok: false };
    try {
      const data = (await call(`/ns/${encodeURIComponent(args.namespace)}/document`, {
        content: args.content,
        ...(args.metadata ? { metadata: args.metadata } : {}),
      })) as { id?: string };
      const id = typeof data?.id === "string" ? data.id : undefined;
      return id ? { ok: true, id } : { ok: true };
    } catch {
      return { ok: false };
    }
  },
});

/**
 * Forget one memory: deletes the Supermemory document when its id is known,
 * otherwise asks Supermemory to forget the closest matching memory by text.
 * Fails soft — the local row is already gone by the time this runs.
 */
export const forget = internalAction({
  args: {
    namespace: v.string(),
    documentId: v.optional(v.string()),
    query: v.optional(v.string()),
  },
  handler: async (_ctx, args): Promise<{ ok: boolean }> => {
    const key = apiKey();
    if (!key) return { ok: false };
    const base = `${BASE}/ns/${encodeURIComponent(args.namespace)}`;
    const headers = {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    };
    try {
      if (args.documentId) {
        const response = await fetchWithDeadline(`${base}/document`, {
          method: "DELETE",
          headers,
          body: JSON.stringify({ ids: [args.documentId] }),
        });
        if (response.ok) return { ok: true };
      }
      if (args.query) {
        const response = await fetchWithDeadline(`${base}/memories/semantic`, {
          method: "DELETE",
          headers,
          body: JSON.stringify({ query: args.query, dryRun: false }),
        });
        return { ok: response.ok };
      }
      return { ok: false };
    } catch {
      return { ok: false };
    }
  },
});
