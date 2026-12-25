// Long-term memories about a user: saved from chat or added by hand, editable and
// deletable (kept in step with Supermemory by the schedulers).

import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import {
  memoryKindValidator,
} from "./schema";
import { assertCanAccessUser } from "./authz";
import type { Id } from "./_generated/dataModel";

/** Save extracted memories, skipping ones already stored word for word. */
export const saveMemories = internalMutation({
  args: {
    userId: v.id("users"),
    items: v.array(
      v.object({ text: v.string(), kind: memoryKindValidator }),
    ),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(100);
    const known = new Set(existing.map((item) => item.text));
    const inserted: Array<{ id: Id<"memories">; text: string }> = [];
    for (const item of args.items) {
      const text = item.text.trim().slice(0, 200);
      if (!text || known.has(text)) continue;
      known.add(text);
      const id = await ctx.db.insert("memories", {
        userId: args.userId,
        text,
        kind: item.kind,
        source: "chat",
        createdAt: Date.now(),
      });
      inserted.push({ id, text });
    }
    return inserted;
  },
});

/** Remember the Supermemory document id of a memory so it can be forgotten there. */
export const setMemorySupermemoryId = internalMutation({
  args: { memoryId: v.id("memories"), supermemoryId: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch("memories", args.memoryId, { supermemoryId: args.supermemoryId });
  },
});

export const listMemoriesInternal = internalQuery({
  args: { userId: v.id("users"), limit: v.optional(v.number()) },
  handler: async (ctx, args) =>
    await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(Math.max(1, Math.min(args.limit ?? 20, 60))),
});

/** The memories the app keeps about a user, newest first (for the UI). */
export const listMemories = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    return await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(60);
  },
});

export const deleteMemory = mutation({
  args: { memoryId: v.id("memories") },
  handler: async (ctx, args) => {
    const memory = await ctx.db.get("memories", args.memoryId);
    if (!memory) return;
    await assertCanAccessUser(ctx, memory.userId);
    await ctx.db.delete("memories", args.memoryId);
    // “忘掉这条” must forget it in Supermemory too, or it can resurface in the
    // profile that gets merged back into the prompt.
    await ctx.scheduler.runAfter(0, internal.supermemory.forget, {
      namespace: memory.userId,
      ...(memory.supermemoryId
        ? { documentId: memory.supermemoryId }
        : { query: memory.text }),
    });
  },
});

/** “改一下这条”：fix a remembered fact without throwing it away. */
export const updateMemory = mutation({
  args: { memoryId: v.id("memories"), text: v.string() },
  handler: async (ctx, args) => {
    const memory = await ctx.db.get("memories", args.memoryId);
    if (!memory) throw new Error("找不到这条记忆");
    await assertCanAccessUser(ctx, memory.userId);
    const text = args.text.trim().slice(0, 200);
    if (!text) throw new Error("记忆不能为空");
    if (text === memory.text) return;
    await ctx.db.patch("memories", args.memoryId, { text });
    // Keep Supermemory in step: forget the old wording, store the new one.
    await ctx.scheduler.runAfter(0, internal.memorySync.syncMemoryAfterEdit, {
      namespace: memory.userId,
      memoryId: args.memoryId,
      oldText: memory.text,
      ...(memory.supermemoryId ? { oldDocumentId: memory.supermemoryId } : {}),
      newText: text,
    });
  },
});

/** “记一条”：the user adds a memory by hand (kind defaults to 事实). */
export const addMemory = mutation({
  args: {
    userId: v.id("users"),
    text: v.string(),
    kind: v.optional(memoryKindValidator),
  },
  handler: async (ctx, args) => {
    await assertCanAccessUser(ctx, args.userId);
    const text = args.text.trim().slice(0, 200);
    if (!text) throw new Error("内容不能为空");
    const existing = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(100);
    const duplicate = existing.find((item) => item.text === text);
    if (duplicate) return duplicate._id;
    const memoryId = await ctx.db.insert("memories", {
      userId: args.userId,
      text,
      kind: args.kind ?? "fact",
      source: "manual",
      createdAt: Date.now(),
    });
    // Keep Supermemory in step so the friend actually knows it.
    await ctx.scheduler.runAfter(0, internal.memorySync.rememberMemory, {
      namespace: args.userId,
      memoryId,
      text,
    });
    return memoryId;
  },
});
