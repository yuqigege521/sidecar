// Publish the built frontend (dist/) to the Convex deployment so it is served
// at https://<deployment>.convex.site via HTTP actions.
//
// Usage: npm run build && npm run publish-site
// Needs VITE_CONVEX_URL (or CONVEX_URL) in the environment or .env.local.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function readEnvLocal() {
  if (!existsSync(".env.local")) return {};
  const env = {};
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
  return env;
}

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectFiles(full));
    else out.push(full);
  }
  return out;
}

const distDir = join(process.cwd(), "dist");
if (!existsSync(distDir)) {
  console.error("dist/ not found. Run `npm run build` first.");
  process.exit(1);
}

const env = { ...readEnvLocal(), ...process.env };
const convexUrl = env.VITE_CONVEX_URL || env.CONVEX_URL;
if (!convexUrl) {
  console.error("Set VITE_CONVEX_URL (e.g. in .env.local) before publishing.");
  process.exit(1);
}

const client = new ConvexHttpClient(convexUrl, { url: convexUrl });
const generateUploadUrl = makeFunctionReference("sidecar:generateUploadUrl");
const registerFile = makeFunctionReference("site:registerFile");
const listFiles = makeFunctionReference("site:listFiles");
const removeFile = makeFunctionReference("site:removeFile");

const files = collectFiles(distDir);
const publishedPaths = new Set();
for (const file of files) {
  const rel = relative(distDir, file).split(sep).join("/");
  const path = "/" + rel;
  publishedPaths.add(path);
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
  const blob = new Blob([readFileSync(file)], { type: contentType });
  const uploadUrl = await client.mutation(generateUploadUrl, {});
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: blob,
  });
  if (!response.ok) {
    console.error(`Upload failed for ${path}: ${response.status}`);
    process.exit(1);
  }
  const { storageId } = await response.json();
  await client.mutation(registerFile, { path, storageId, contentType });
  console.log(`published ${path} (${blob.size} bytes)`);
}

// Drop files from previous builds whose hashed names are no longer in dist/.
const live = await client.query(listFiles, {});
for (const entry of live) {
  if (!publishedPaths.has(entry.path)) {
    await client.mutation(removeFile, { fileId: entry._id });
    console.log(`removed stale ${entry.path}`);
  }
}

const finalList = await client.query(listFiles, {});
console.log(`done: ${finalList.length} files live at ${convexUrl.replace(".convex.cloud", ".convex.site")}/`);
