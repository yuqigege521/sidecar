// Shared helpers for the live checks in this folder.
//
// Every live check talks to the deployed Convex backend (default:
// https://outgoing-mouse-31.convex.cloud, override with CONVEX_URL) and calls
// internal functions through the Convex CLI, which reads CONVEX_DEPLOY_KEY
// from the environment (or the deployment's own login). They create their own
// device user with throwaway data and delete their sessions when done.
//
//   CONVEX_DEPLOY_KEY=... npm run verify:live
//   node scripts/live-checks/check-usage.cjs        # one check

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const URL = (process.env.CONVEX_URL || "https://outgoing-mouse-31.convex.cloud").replace(/\/$/, "");

let convexBrowser;
try {
  convexBrowser = require("convex/browser");
} catch {
  console.error("Run `npm install` first (convex is a dependency of this repo).");
  process.exit(2);
}
const { ConvexHttpClient } = convexBrowser;
let makeFunctionReference;
try {
  makeFunctionReference = require("convex/server").makeFunctionReference;
} catch {
  // very old convex: fall back to a plain string path
  makeFunctionReference = (name) => name;
}

const client = new ConvexHttpClient(URL, { url: URL });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Run an internal function (by its path, e.g. "usage:summary") with the CLI. */
function run(fn, args) {
  const json = JSON.stringify(args ?? {});
  const quoted = `"${json.replace(/"/g, '\\"')}"`;
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const res = spawnSync(`${npx} convex run ${fn} ${quoted}`, {
    cwd: ROOT,
    env: process.env,
    encoding: "utf8",
    shell: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    ok: res.status === 0,
    out: (res.stdout || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim(),
    err: (res.stderr || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim(),
  };
}

function fn(name) {
  return makeFunctionReference(name);
}

async function login(nickname) {
  const deviceId = `live-check-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const userId = await client.mutation(fn("users:login"), { deviceId, nickname });
  return { deviceId, userId };
}

async function newSession(userId, persona = "friend") {
  return await client.mutation(fn("sidecar:ensureSession"), { userId, persona });
}

async function ask(sessionId, text) {
  return await client.action(fn("sidecar:ask"), { sessionId, text });
}

async function upload(file) {
  const uploadUrl = await client.mutation(fn("sidecar:generateUploadUrl"), {});
  const bytes = fs.readFileSync(path.join(__dirname, "fixtures", file));
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: bytes,
  });
  const json = await res.json();
  return json.storageId;
}

async function remarks(sessionId) {
  const r = run("sidecar:listRemarks", { sessionId });
  if (!r.ok) return [];
  return JSON.parse(r.out);
}

async function waitFor(predicate, { tries = 30, every = 3000, onWait } = {}) {
  for (let i = 0; i < tries; i++) {
    const value = await predicate(i);
    if (value) return value;
    if (onWait) onWait(i);
    await sleep(every);
  }
  return null;
}

function cleanup(sessionId) {
  if (!sessionId) return { ok: true };
  return run("sidecar:deleteSession", { sessionId });
}

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

/** A check that depends on model output: reported, but never fails the run. */
function warn(name, ok, detail) {
  console.log(`${ok ? "PASS" : "WARN"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function finish() {
  console.log(failures === 0 ? "LIVE CHECK OK" : `LIVE CHECK FAILED: ${failures} check(s)`);
  process.exit(failures === 0 ? 0 : 1);
}

module.exports = {
  URL,
  ROOT,
  client,
  fn,
  run,
  sleep,
  login,
  newSession,
  ask,
  upload,
  remarks,
  waitFor,
  cleanup,
  check,
  warn,
  finish,
};
