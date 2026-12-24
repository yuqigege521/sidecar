// Sidecar end-to-end checks (headless Chrome via puppeteer-core).
//
//   npm run e2e        → live site: sign-in gate, demo, 中文 ↔ English toggle
//   npm run e2e:full   → the above + a device-mode flow on a local vite server
//                        (sign in by nickname → start a chat → send a message
//                        → wait for the model's reply → clean the session up)
//
// Requirements: Google Chrome installed (set CHROME_PATH to override the
// path this script guesses), network access to the live site, and for
// e2e:full a local `npx vite` run from the repo (the script starts it).
//
// Options:
//   --url <url>       gate URL to test (default https://outgoing-mouse-31.convex.site/)
//   --device          also run the local device-mode flow
//   --keep            keep the screenshots in e2e/.out (default: deleted)
//   --headed          show the browser window (debugging)

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const puppeteer = require("puppeteer-core");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(__dirname, ".out");
const LIVE_URL = "https://outgoing-mouse-31.convex.site/";
const DEV_URL = "http://127.0.0.1:5173/";
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const TARGET = option("--url", LIVE_URL);
const WITH_DEVICE = flag("--device");
const KEEP = flag("--keep");
const HEADED = flag("--headed");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe")
      : "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const hit = candidates.find((file) => fs.existsSync(file));
  if (!hit) {
    throw new Error(
      "Chrome not found. Set CHROME_PATH to your Chrome/Chromium executable.",
    );
  }
  return hit;
}

async function launch() {
  return puppeteer.launch({
    executablePath: chromePath(),
    headless: HEADED ? false : "new",
    args: ["--no-first-run", "--disable-gpu", "--window-size=1440,1000"],
    defaultViewport: { width: 1440, height: 1000 },
  });
}

/** Collect console errors / uncaught page errors for a page. */
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });
  return errors;
}

async function clickButtonText(page, text) {
  return page.evaluate((label) => {
    const el = [...document.querySelectorAll("button")].find(
      (b) => (b.textContent || "").trim() === label,
    );
    if (!el) return false;
    el.click();
    return true;
  }, text);
}

async function bodyText(page) {
  return page.evaluate(() => document.body.innerText);
}

/** Wait for the page to finish reloading and settle. */
async function settle(page, ms = 2500) {
  await page
    .waitForNetworkIdle({ idleTime: 600, timeout: 30000 })
    .catch(() => undefined);
  await sleep(ms);
}

// ---------------------------------------------------------------------------
// 1. Live gate: renders, demo present, 中文 ↔ English toggle, no console errors
// ---------------------------------------------------------------------------
async function checkGate() {
  console.log(`\n== gate + i18n @ ${TARGET} ==`);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = watchErrors(page);
    await page.goto(TARGET, { waitUntil: "networkidle2", timeout: 60000 });
    await sleep(2500);

    const zhText = await bodyText(page);
    check("html lang is zh-CN", (await page.evaluate(() => document.documentElement.lang)) === "zh-CN");
    check("gate shows the WorkOS sign-in", zhText.includes("使用 WorkOS 登录") || zhText.includes("先不登录"));
    check("gate shows the demo", zhText.includes("它平时大概是这样陪你的"));
    check("language toggle present", (await page.evaluate(() =>
      [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "EN"),
    )));
    await page.screenshot({ path: path.join(OUT_DIR, "gate-zh.png") });

    // → English
    const toggled = await clickButtonText(page, "EN");
    await settle(page, 1500);
    const enText = await bodyText(page);
    const enState = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      stored: localStorage.getItem("sidecar_lang"),
    }));
    check("EN toggle clicked", toggled);
    check("html lang flips to en", enState.lang === "en", enState.lang);
    check("title is English", /companion|voice/i.test(enState.title), enState.title);
    check("preference stored", enState.stored === "en", String(enState.stored));
    check("gate copy is English", enText.includes("Sign in with WorkOS") && enText.includes("Skip sign-in"));
    check("demo copy is English", enText.includes("What hanging out with it looks like"));
    check("no Chinese UI text left", !/[\u4e00-\u9fff]/.test(enText.replace(/中文/g, "")));
    await page.screenshot({ path: path.join(OUT_DIR, "gate-en.png") });

    // → back to 中文
    const back = await clickButtonText(page, "中文");
    await settle(page, 1500);
    const backText = await bodyText(page);
    check("toggle back to 中文", back && (await page.evaluate(() => document.documentElement.lang)) === "zh-CN");
    check("Chinese copy is back", backText.includes("使用 WorkOS 登录") || backText.includes("先不登录"));
    check("no console errors", errors.length === 0, errors.join(" | ") || undefined);
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// 2. Device-mode flow on a local vite server (no WorkOS client id)
// ---------------------------------------------------------------------------
async function startDevServer() {
  const envFile = path.join(ROOT, ".env.devicemode.local");
  // An empty VITE_WORKOS_CLIENT_ID switches the app to device-mode sign-in.
  fs.writeFileSync(envFile, "VITE_WORKOS_CLIENT_ID=\n", "ascii");
  const viteArgs = [
    "vite",
    "--mode",
    "devicemode",
    "--host",
    "127.0.0.1",
    "--port",
    "5173",
    "--strictPort",
  ];
  const vite =
    process.platform === "win32"
      ? spawn("cmd.exe", ["/c", "npx", ...viteArgs], {
          cwd: ROOT,
          stdio: "ignore",
          windowsHide: true,
        })
      : spawn("npx", viteArgs, { cwd: ROOT, stdio: "ignore" });
  const cleanup = () => {
    try {
      if (process.platform === "win32" && vite.pid) {
        spawn("taskkill", ["/pid", String(vite.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
      } else {
        vite.kill();
      }
    } catch {
      // already gone
    }
    try {
      fs.rmSync(envFile, { force: true });
    } catch {
      // ignore
    }
  };
  for (let i = 0; i < 60; i++) {
    await sleep(700);
    try {
      const res = await fetch(DEV_URL);
      if (res.ok) return cleanup;
    } catch {
      // not up yet
    }
  }
  cleanup();
  throw new Error("vite dev server did not come up on 127.0.0.1:5173");
}

async function checkDeviceFlow() {
  console.log("\n== device-mode flow (local vite) ==");
  const stop = await startDevServer();
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = watchErrors(page);
    const deviceId = `e2e-${Date.now()}`;
    await page.evaluateOnNewDocument((id) => {
      try {
        localStorage.setItem("sidecar_device_id", id);
        localStorage.setItem("sidecar_onboarded", "1");
      } catch {
        // ignore
      }
    }, deviceId);
    await page.goto(DEV_URL, { waitUntil: "networkidle2", timeout: 60000 });
    await sleep(2500);

    let text = await bodyText(page);
    check("device gate shows", text.includes("我该怎么称呼你") || text.includes("先不登录") || text.includes("进入我的搭子"));
    // Sign in with a nickname (device mode).
    await page.evaluate(() => {
      const input = document.querySelector("#nickname");
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(input, "E2E");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await page.keyboard.press("Enter").catch(() => undefined);
    await page.evaluate(() => {
      const form = document.querySelector("form");
      if (form) form.requestSubmit();
    });
    await settle(page, 2500);
    text = await bodyText(page);
    const onLanding = /最近的对话|Recent conversations/.test(text);
    check("landing after device sign-in", onLanding);
    if (!onLanding) {
      await page.screenshot({ path: path.join(OUT_DIR, "device-landing-fail.png") });
      check("no console errors", errors.length === 0, errors.join(" | ") || undefined);
      return;
    }

    // Start a chat (type mode) and send one message.
    const started = await clickButtonText(page, "打字聊天 →");
    await settle(page, 2500);
    text = await bodyText(page);
    check("chat view opens", started && /实时聊天|聊天记录/.test(text));
    // TalkPanel input has the placeholder “或者直接打字和它聊…” / “Or just type to chat…”.
    const handle = await page.evaluateHandle(() =>
      [...document.querySelectorAll("input, textarea")].find((n) =>
        /打字|type/i.test(n.getAttribute("placeholder") || ""),
      ),
    );
    const inputEl = handle.asElement();
    check("chat input found", Boolean(inputEl));
    if (inputEl) {
      await inputEl.click();
      await inputEl.type("e2e ping");
      const beforeCount = (await bodyText(page)).length;
      await page.keyboard.press("Enter");
      // Wait for the message to appear and the agent's reply to land.
      let replied = false;
      for (let i = 0; i < 45; i++) {
        await sleep(2000);
        const t2 = await bodyText(page);
        if (t2.includes("e2e ping") && !/正在想怎么回你/.test(t2) && t2.length > beforeCount + 10) {
          replied = true;
          break;
        }
      }
      check("agent replied to the message", replied);
    }
    await page.screenshot({ path: path.join(OUT_DIR, "device-chat.png") });

    // Clean up: go back to the landing page and delete the test conversation
    // (two-step delete in “最近的对话”) so the deployment isn't left with it.
    const back = await clickButtonText(page, "← 返回");
    await settle(page, 1800);
    const onLandingAgain = /最近的对话/.test(await bodyText(page));
    check("back to landing", back && onLandingAgain);
    if (onLandingAgain) {
      await clickButtonText(page, "删");
      await sleep(600);
      await clickButtonText(page, "确认删");
      await settle(page, 1800);
      const afterDelete = await bodyText(page);
      check(
        "test conversation deleted",
        afterDelete.includes("还没有对话") || afterDelete.includes("已删除"),
      );
      await page.screenshot({ path: path.join(OUT_DIR, "device-after-delete.png") });
    }
    check("no console errors", errors.length === 0, errors.join(" | ") || undefined);
  } finally {
    await browser.close();
    stop();
  }
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  try {
    await checkGate();
    if (WITH_DEVICE) await checkDeviceFlow();
  } catch (error) {
    failures += 1;
    console.log("ERROR:", error && error.message ? error.message : error);
  } finally {
    if (KEEP) {
      console.log(`\nscreenshots kept in ${OUT_DIR}`);
    } else {
      try {
        fs.rmSync(OUT_DIR, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
  console.log(failures === 0 ? "\nE2E OK" : `\nE2E FAILED: ${failures} check(s)`);
  process.exit(failures === 0 ? 0 : 1);
})();
