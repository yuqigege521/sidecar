// Publish the built frontend (dist/) to the Convex deployment so it is served
// at https://<deployment>.convex.site via HTTP actions.
//
// Usage: npm run build && npm run publish-site
// Needs VITE_CONVEX_URL (or CONVEX_URL) in the environment or .env.local, and
// CONVEX_DEPLOY_KEY (dashboard → Settings → Deploy keys) because the site file
// functions are internal — only the deploy key can change what the site serves.
// The internal functions are called through `npx convex run`, which uses that key.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, relative, sep } from "node:path";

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
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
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

const stripAnsi = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

/** Run a Convex function through the CLI (uses CONVEX_DEPLOY_KEY from the env). */
function runFunction(path, args) {
  const json = JSON.stringify(args ?? {});
  let result;
  if (process.platform === "win32") {
    const quoted = `"${json.replace(/"/g, '\\"')}"`;
    result = spawnSync(`npx.cmd convex run ${path} ${quoted}`, {
      cwd: process.cwd(),
      env: process.env,
      encoding: "utf8",
      shell: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  } else {
    result = spawnSync("npx", ["convex", "run", path, json], {
      cwd: process.cwd(),
      env: process.env,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
  }
  const stdout = stripAnsi(result.stdout || "").trim();
  const stderr = stripAnsi(result.stderr || "").trim();
  if (result.status !== 0) {
    throw new Error(
      `${path} failed: ${(stderr || stdout).split("\n").slice(-4).join(" ").slice(0, 400)}`,
    );
  }
  try {
    return JSON.parse(stdout);
  } catch {
    return stdout;
  }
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
if (!env.CONVEX_DEPLOY_KEY) {
  console.error(
    "Set CONVEX_DEPLOY_KEY (dashboard → Settings → Deploy keys, or `npx convex deploy-key create`) before publishing:\n" +
      "  the site file functions are internal, so only a deploy key can replace what the site serves.",
  );
  process.exit(1);
}
process.env.CONVEX_DEPLOY_KEY = env.CONVEX_DEPLOY_KEY;

const files = collectFiles(distDir);
const publishedPaths = new Set();
for (const file of files) {
  const rel = relative(distDir, file).split(sep).join("/");
  const path = "/" + rel;
  publishedPaths.add(path);
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
  const blob = new Blob([readFileSync(file)], { type: contentType });
  const uploadUrl = runFunction("sidecar:generateUploadUrl", {});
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
  runFunction("site:registerFile", { path, storageId, contentType });
  console.log(`published ${path} (${blob.size} bytes)`);
}

// Drop files from previous builds whose hashed names are no longer in dist/.
const live = runFunction("site:listFiles", {});
for (const entry of live) {
  if (!publishedPaths.has(entry.path)) {
    runFunction("site:removeFile", { fileId: entry._id });
    console.log(`removed stale ${entry.path}`);
  }
}

const finalList = runFunction("site:listFiles", {});
console.log(
  `done: ${finalList.length} files live at ${convexUrl.replace(".convex.cloud", ".convex.site")}/`,
);
