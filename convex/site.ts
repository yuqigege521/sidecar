import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

/** Guess a content type from the file extension of a path. */
function contentTypeFor(path: string): string {
  const match = path.match(/(\.[a-z0-9]+)$/i);
  const ext = match ? match[1].toLowerCase() : "";
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

/** Register (or replace) a built frontend file so the HTTP router can serve it.
 *  Internal: only the deploy key / CLI (scripts/publish-site.mjs) can change
 *  what the public site serves. */
export const registerFile = internalMutation({
  args: {
    path: v.string(),
    storageId: v.id("_storage"),
    contentType: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const path = args.path.startsWith("/") ? args.path : `/${args.path}`;
    const existing = await ctx.db
      .query("siteFiles")
      .withIndex("by_path", (q) => q.eq("path", path))
      .first();
    if (existing) {
      await ctx.storage.delete(existing.storageId);
      await ctx.db.patch("siteFiles", existing._id, {
        storageId: args.storageId,
        contentType: args.contentType ?? contentTypeFor(path),
      });
      return existing._id;
    }
    return await ctx.db.insert("siteFiles", {
      path,
      storageId: args.storageId,
      contentType: args.contentType ?? contentTypeFor(path),
    });
  },
});

/** What frontend files are currently published. */
export const listFiles = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.db.query("siteFiles").take(100),
});

/** Remove a published file (and its blob) — used when a build replaces old assets. */
export const removeFile = internalMutation({
  args: { fileId: v.id("siteFiles") },
  handler: async (ctx, args) => {
    const file = await ctx.db.get("siteFiles", args.fileId);
    if (!file) return;
    await ctx.storage.delete(file.storageId);
    await ctx.db.delete("siteFiles", args.fileId);
  },
});

export const getFileInternal = internalQuery({
  args: { path: v.string() },
  handler: async (ctx, args) =>
    await ctx.db
      .query("siteFiles")
      .withIndex("by_path", (q) => q.eq("path", args.path))
      .first(),
});
