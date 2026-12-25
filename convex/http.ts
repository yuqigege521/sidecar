import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";

/**
 * Serve the built Vite frontend from Convex HTTP actions so the app is
 * reachable at https://<deployment>.convex.site/ without a separate host.
 * Files are uploaded to Convex file storage and registered in `siteFiles`.
 */
async function serveFile(
  ctx: ActionCtx,
  path: string,
  cacheControl: string,
): Promise<Response> {
  const file = await ctx.runQuery(internal.site.getFileInternal, { path });
  if (!file) {
    return new Response("Not found", { status: 404 });
  }
  const blob = await ctx.storage.get(file.storageId);
  if (!blob) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(blob, {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const http = httpRouter();

const serveIndex = httpAction(async (ctx) => {
  return await serveFile(ctx, "/index.html", "no-cache");
});

http.route({
  path: "/",
  method: "GET",
  handler: serveIndex,
});

http.route({
  path: "/index.html",
  method: "GET",
  handler: serveIndex,
});

// Reloads and browser back/forward on a shared conversation URL.
http.route({
  pathPrefix: "/s/",
  method: "GET",
  handler: serveIndex,
});

// WorkOS AuthKit redirects back here after sign-in; the SPA handles the code.
http.route({
  path: "/callback",
  method: "GET",
  handler: serveIndex,
});

http.route({
  path: "/convex.svg",
  method: "GET",
  handler: httpAction(async (ctx) => {
    return await serveFile(ctx, "/convex.svg", "public, max-age=86400");
  }),
});

http.route({
  pathPrefix: "/assets/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const pathname = new URL(request.url).pathname;
    return await serveFile(ctx, pathname, "public, max-age=31536000, immutable");
  }),
});

export default http;
