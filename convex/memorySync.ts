"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

/**
 * After the user edits a remembered fact: forget the old wording in
 * Supermemory and store the new wording, then remember the new document id so
 * a later deletion can find it. Fails soft — the local row is already right.
 */
export const syncMemoryAfterEdit = internalAction({
  args: {
    namespace: v.string(),
    memoryId: v.id("memories"),
    oldText: v.string(),
    oldDocumentId: v.optional(v.string()),
    newText: v.string(),
  },
  handler: async (ctx, args): Promise<void> => {
    try {
      await ctx.runAction(internal.supermemory.forget, {
        namespace: args.namespace,
        ...(args.oldDocumentId
          ? { documentId: args.oldDocumentId }
          : { query: args.oldText }),
      });
    } catch {
      // Supermemory is optional
    }
    try {
      const saved: { ok: boolean; id?: string } = await ctx.runAction(
        internal.supermemory.remember,
        {
          namespace: args.namespace,
          content: args.newText,
          metadata: { source: "chat" },
        },
      );
      if (saved.ok && saved.id) {
        await ctx.runMutation(internal.memories.setMemorySupermemoryId, {
          memoryId: args.memoryId as Id<"memories">,
          supermemoryId: saved.id,
        });
      }
    } catch {
      // Supermemory is optional
    }
  },
});

/**
 * After the user adds a memory by hand: store it in Supermemory and remember
 * the document id so a later edit/delete can find it. Fails soft.
 */
export const rememberMemory = internalAction({
  args: {
    namespace: v.string(),
    memoryId: v.id("memories"),
    text: v.string(),
  },
  handler: async (ctx, args): Promise<void> => {
    try {
      const saved: { ok: boolean; id?: string } = await ctx.runAction(
        internal.supermemory.remember,
        {
          namespace: args.namespace,
          content: args.text,
          metadata: { source: "manual" },
        },
      );
      if (saved.ok && saved.id) {
        await ctx.runMutation(internal.memories.setMemorySupermemoryId, {
          memoryId: args.memoryId as Id<"memories">,
          supermemoryId: saved.id,
        });
      }
    } catch {
      // Supermemory is optional
    }
  },
});
