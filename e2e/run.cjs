// Close friend end-to-end checks (headless Chrome via puppeteer-core).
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
//   --keep            keep this suite's screenshots in e2e/.out/browser
//                     (default: delete only this suite's directory)
//   --headed          show the browser window (debugging)

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const puppeteer = require("puppeteer-core");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(__dirname, ".out", "browser");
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
const WITH_SCREENSHOT_DIALOG = flag("--lightbox");
const KEEP = flag("--keep");
const HEADED = flag("--headed");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function withDeadline(promise, label, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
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

async function launch(withFakeAudio = false) {
  return puppeteer.launch({
    executablePath: chromePath(),
    headless: HEADED ? false : "new",
    protocolTimeout: 15000,
    args: [
      "--no-first-run",
      "--disable-gpu",
      "--window-size=1440,1000",
      ...(withFakeAudio
        ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]
        : []),
    ],
    defaultViewport: { width: 1440, height: 1000 },
  });
}

/** Collect console errors / uncaught page errors for a page. */
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + (e.stack || e.message)));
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
    const brand = await page.evaluate(() => ({
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.getAttribute("content") || "",
    }));
    check("page title uses Close friend", brand.title.startsWith("Close friend"));
    check("description uses Close friend", brand.description.includes("Close friend"));
    check("gate shows the WorkOS sign-in", zhText.includes("使用 WorkOS 登录") || zhText.includes("先不登录"));
    check("gate shows the prerecorded demo", zhText.includes("往下滑，看它和你说几句"));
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
    check("English title uses Close friend", enState.title.startsWith("Close friend"));
    check("gate copy is English", enText.includes("Sign in with WorkOS") && enText.includes("Try without an account"));
    check("demo copy is English", enText.includes("Scroll down. Watch a friendship unfold"));
    check(
      "English trial privacy wording remains explicit",
      enText.includes("processed by cloud AI"),
    );
    check("no Chinese UI text left", !/[\u4e00-\u9fff]/.test(enText.replace(/中文/g, "")));
    await page.screenshot({ path: path.join(OUT_DIR, "gate-en.png") });

    // → back to 中文
    const back = await clickButtonText(page, "中文");
    await settle(page, 1500);
    const backText = await bodyText(page);
    check("toggle back to 中文", back && (await page.evaluate(() => document.documentElement.lang)) === "zh-CN");
    check("Chinese copy is back", backText.includes("使用 WorkOS 登录") || backText.includes("先不登录"));
    check("no console errors", errors.length === 0, errors.join(" | ") || undefined);

    // A callback without a login in progress should not remain as the app URL.
    // (The successful exchange uses the same post-auth pathname cleanup.)
    await page.goto(new URL("/callback", TARGET).href, { waitUntil: "networkidle2", timeout: 60000 });
    await settle(page, 1200);
    check("a bare auth callback is normalized to home", (await page.evaluate(() => window.location.pathname)) === "/");
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// 2. Device-mode flow on a local vite server (no WorkOS client id)
// ---------------------------------------------------------------------------
async function installStreamingMock(page) {
  await page.evaluateOnNewDocument(() => {
    window.__sttConnections = 0;
    const NativeWebSocket = window.WebSocket;
    class FakeStreamingSocket {
      constructor(url) {
        this.url = url;
        this.readyState = 0;
        this.binaryType = "blob";
        this.onmessage = null;
        this.onclose = null;
        this.onerror = null;
        window.__sidecarStt = this;
        window.__sttConnections += 1;
        setTimeout(() => { this.readyState = 1; }, 20);
      }
      send() {}
      close() {
        this.readyState = 3;
        if (this.onclose) this.onclose({});
      }
      emit(message) {
        if (this.onmessage) this.onmessage({ data: JSON.stringify(message) });
      }
    }
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args, receiver) {
        if (String(args[0]).startsWith("wss://streaming.assemblyai.com/")) {
          return new FakeStreamingSocket(args[0]);
        }
        return Reflect.construct(target, args, receiver);
      },
    });
  });
}

async function installCaptureMock(page) {
  // Use a real canvas-backed MediaStream: no OS permission prompt, but the
  // actual video element / frame capture code in ScreenPanel still runs.
  await page.evaluate(() => {
    window.__displayRequests = [];
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      window.__displayRequests.push(options);
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const context = canvas.getContext("2d");
      context.fillStyle = "#172554";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#22c55e";
      context.fillRect(640, 360, 640, 360);
      context.fillStyle = "white";
      context.font = "48px sans-serif";
      context.fillText("DESKTOP TEST", 60, 120);
      const stream = canvas.captureStream(5);
      const track = stream.getVideoTracks()[0];
      const nativeSettings = track.getSettings.bind(track);
      track.getSettings = () => ({
        ...nativeSettings(),
        displaySurface: "monitor",
        width: 1280,
        height: 720,
      });
      window.__setCaptureColor = (color) => {
        context.fillStyle = color;
        context.fillRect(640, 360, 640, 360);
        if (typeof track.requestFrame === "function") track.requestFrame();
      };
      window.__setCaptureText = (text) => {
        context.fillStyle = "white";
        context.fillRect(600, 20, 620, 170);
        context.fillStyle = "#111827";
        context.font = "38px sans-serif";
        context.fillText(text, 615, 90, 595);
        if (typeof track.requestFrame === "function") track.requestFrame();
      };
      window.__captureTrack = track;
      // Exercise actual adjacent changed frames, not repeated manual canvas writes.
      // The small counter never changes the model's white test caption.
      let pulse = 0;
      window.__captureSequence = () => pulse;
      const pulseTimer = window.setInterval(() => {
        context.fillStyle = "#f8fafc";
        context.fillRect(20, 680, 130, 28);
        context.fillStyle = "#0f172a";
        context.font = "18px sans-serif";
        context.fillText(`FRAME ${pulse++}`, 22, 701);
        if (typeof track.requestFrame === "function") track.requestFrame();
      }, 120);
      track.addEventListener("ended", () => window.clearInterval(pulseTimer), { once: true });
      window.__stopCapturePulse = () => window.clearInterval(pulseTimer);
      return stream;
    };
  });
}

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

async function checkLiveScreenshotDialog(page, deviceId) {
  if (!deviceId.startsWith("e2e-")) throw new Error("dialog test requires a throwaway user");
  const live = require("../scripts/live-checks/lib.cjs");
  const user = await live.client.query(live.fn("users:getByDevice"), { deviceId });
  const sessions = await live.client.query(live.fn("sidecar:listSessions"), { userId: user._id });
  const sessionId = sessions[sessions.length - 1]?._id;
  if (!sessionId) return check("screenshot dialog has a test session", false);
  const addFrame = async (file, text) => {
    const storageId = await live.upload(file);
    const snap = live.run("snapshots:recordSnapshot", { sessionId, storageId });
    const snapshotId = snap.ok ? JSON.parse(snap.out) : null;
    const remark = live.run("remarks:addAgentRemark", {
      sessionId,
      kind: "remark",
      text,
      snapshotId,
      focus: { x: 0.2, y: 0.3, w: 0.3, h: 0.2 },
    });
    return snap.ok && remark.ok;
  };
  check("first screenshot fixture attached", await addFrame("fake-game.jpg", "e2e frame one"));
  let found = false;
  for (let i = 0; i < 30; i++) {
    const clicked = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button[aria-label="放大这张屏幕截图"]')];
      const button = buttons[buttons.length - 1];
      if (button) button.click();
      return Boolean(button);
    });
    if (clicked) { found = true; break; }
    await sleep(400);
  }
  if (!found) return check("screenshot opens a top-layer dialog", false);
  let nativeOpen = false;
  for (let i = 0; i < 60; i++) {
    nativeOpen = await page.evaluate(() => {
      const dialog = document.querySelector("[data-screenshot-lightbox]");
      return Boolean(dialog?.open && dialog.matches(":modal"));
    });
    if (nativeOpen) break;
    await sleep(250);
  }
  const first = await page.evaluate(() => {
    const dialog = document.querySelector("[data-screenshot-lightbox]");
    const rect = dialog?.getBoundingClientRect();
    return {
      modal: Boolean(dialog?.matches(":modal")),
      open: Boolean(dialog?.open),
      src: dialog?.querySelector("img")?.src,
      centerX: rect ? rect.left + rect.width / 2 : 0,
      centerY: rect ? rect.top + rect.height / 2 : 0,
      visible: Boolean(rect && rect.width > 0 && rect.height > 0 && getComputedStyle(dialog).display !== "none"),
      width: innerWidth,
      height: innerHeight,
    };
  });
  check(
    "screenshot opens in the real native top layer",
    found && first.open && first.modal && first.visible && Boolean(first.src),
    JSON.stringify(first),
  );
  check(
    "dialog is centered in the viewport, not clipped by its chat card",
    Math.abs(first.centerX - first.width / 2) < 40 && Math.abs(first.centerY - first.height / 2) < 60,
    JSON.stringify(first),
  );
  check("second screenshot arrives while the first is open", await addFrame("fake-dialog.jpg", "e2e frame two, live"));
  await sleep(2000);
  const afterLive = await page.evaluate(() => ({
    count: document.querySelectorAll("[data-screenshot-lightbox][open]").length,
    src: document.querySelector("[data-screenshot-lightbox] img")?.src,
  }));
  check("an arriving screenshot cannot cover or stack the open image", afterLive.count === 1, JSON.stringify(afterLive));
  check("the open frame stays stable as newer messages arrive", afterLive.src === first.src);
  await page.screenshot({ path: path.join(OUT_DIR, "screenshot-lightbox.png") });
  await page.keyboard.press("Escape");
  await sleep(600);
  check("the screenshot dialog closes cleanly", (await page.evaluate(() =>
    document.querySelectorAll("[data-screenshot-lightbox][open]").length,
  )) === 0);
}

async function checkDeviceFlow() {
  console.log("\n== device-mode flow (local vite) ==");
  const stop = await startDevServer();
  const browser = await launch(true);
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
    await installStreamingMock(page);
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

    // Start voice, then feed it deterministic STT frames. A pause must not
    // immediately become a separate user bubble or a new model request.
    const voiceStarted = await clickButtonText(page, "语音开聊");
    check("voice chat opens", voiceStarted);
    let socketReady = false;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      socketReady = await page.evaluate(() => Boolean(window.__sidecarStt?.readyState === 1));
      if (socketReady) break;
    }
    check("streaming STT connected (deterministic mock)", socketReady);
    if (socketReady) {
      const emit = async (order, transcript, final, confidence) => page.evaluate(({ order, transcript, final, confidence }) => {
        const message = { type: "Turn", turn_order: order, transcript, end_of_turn: final };
        if (typeof confidence === "number") {
          // Protocol-only evidence, not an OS audio or microphone fixture.
          message.words = [{ text: transcript, start: 0, end: 180, confidence }];
        }
        window.__sidecarStt.emit(message);
      }, { order, transcript, final, confidence });
      const userBubbles = () => page.evaluate(() =>
        [...document.querySelectorAll('.justify-end .bg-\\[\\#101114\\]')].map((node) => node.textContent),
      );
      await page.evaluate(() => window.__sidecarStt.emit({ type: "Begin" }));
      const vadThreshold = await page.evaluate(() => new URL(window.__sidecarStt.url).searchParams.get("vad_threshold"));
      check("voice detection uses the documented reduced-noise setting", vadThreshold === "0.35");
      await emit(0, "我想知道关于 AI 的新闻", true);
      await sleep(700);
      let bubbles = await userBubbles();
      check("a pause does not send an early reply", bubbles.length === 0, JSON.stringify(bubbles));
      check("settling state is visible", (await bodyText(page)).includes("停顿中…继续说"));

      await emit(1, "都有什么呢？", false);
      await sleep(350);
      await emit(1, "都有什么呢？", true);
      await sleep(900);
      bubbles = await userBubbles();
      check("continued speech still stays unsent", bubbles.length === 0);
      let combined = false;
      for (let i = 0; i < 25; i++) {
        await sleep(300);
        bubbles = await userBubbles();
        if (bubbles.some((text) => text.includes("我想知道关于 AI 的新闻") && text.includes("都有什么呢？"))) {
          combined = true;
          break;
        }
      }
      check("short-pause fragments are merged into one message", combined, JSON.stringify(bubbles));

      const beforeFillers = bubbles.length;
      await emit(2, "嗯。", true);
      await emit(3, "嗯。", true);
      await sleep(2200);
      bubbles = await userBubbles();
      check("lone fillers do not become questions", bubbles.length === beforeFillers && !bubbles.some((text) => /^嗯[。.!！]*$/.test(text)), JSON.stringify(bubbles));
      await emit(4, "是", true, 0.2);
      await sleep(2200);
      bubbles = await userBubbles();
      check("a short low-evidence yes is not turned into a new message",
        bubbles.length === beforeFillers && !bubbles.some((text) => /^是[。.]*$/.test(text)),JSON.stringify(bubbles));
      await emit(5, "是的", true, 0.95);
      let realShortAnswer = false;
      for (let i = 0; i < 24; i++) {
        await sleep(300);
        bubbles = await userBubbles();
        if (bubbles.some((text) => text === "是的")) { realShortAnswer = true; break; }
      }
      check("a clear short yes remains a valid user turn", realShortAnswer, JSON.stringify(bubbles));
      // A real unexpected WS close is enough to test bounded reconnect and
      // cancellation; no permission prompt or real AssemblyAI WS is involved.
      const firstConnectionCount = await page.evaluate(() => window.__sttConnections);
      await page.evaluate(() => window.__sidecarStt.close());
      let recovered = false;
      for (let i = 0; i < 40; i++) {
        await sleep(250);
        const count = await page.evaluate(() => window.__sttConnections);
        if (count > firstConnectionCount) {
          recovered = true;
          break;
        }
      }
      check("an unexpected disconnect reconnects once", recovered);
      if (recovered) {
        await page.evaluate(() => window.__sidecarStt.emit({ type: "Begin" }));
      }
      const beforeStop = await page.evaluate(() => window.__sttConnections);
      await page.evaluate(() => window.__sidecarStt.close());
      await sleep(250);
      const stopped = (await clickButtonText(page, "结束语音")) || (await clickButtonText(page, "取消"));
      await sleep(1800);
      check(
        "manually stopping cancels the next reconnect",
        stopped && (await page.evaluate(() => window.__sttConnections)) === beforeStop,
      );
      check(
        "stopping clears the stale reconnect caption",
        !(await bodyText(page)).includes("秒后重连"),
      );
    }

    // The merged message may already be answered; typed chat stays usable in
    // the very same session. Only click the landing action if we're not here.
    const chatAlreadyOpen = /实时聊天|聊天记录/.test(await bodyText(page));
    const started = chatAlreadyOpen || (await clickButtonText(page, "打字聊天 →"));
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

    const sessionPathname = await page.evaluate(() => window.location.pathname);
    check("conversation has a stable /s/:id permalink", /^\/s\/[A-Za-z0-9_-]{6,100}$/.test(sessionPathname), sessionPathname);
    await page.evaluate(() => { window.__beforeNavigationCheck = true; });
    try {
      console.log("Navigation: create the Chrome DevTools session");
      const cdp = await withDeadline(page.createCDPSession(), "create CDP session", 10000);
      await withDeadline(cdp.send("Page.enable"), "enable the Page protocol", 10000);
      // Exercise Chrome's real reload command without relying on this driver
      // version's navigation-wait lifecycle. The old marker and restored text
      // below still verify that the document genuinely reloaded.
      console.log("Navigation: request the real Chrome reload");
      await withDeadline(cdp.send("Page.reload", {}), "Chrome's Page.reload command", 10000);
      await withDeadline(cdp.detach(), "detach the navigation CDP session", 10000);
      console.log("Navigation: verify destruction of the old document");
      await withDeadline(
        page.waitForFunction(() => !window.__beforeNavigationCheck, { timeout: 10000 }),
        "wait for the reloaded document",
        15000,
      );
    } catch (error) {
      const diagnostic = await Promise.race([
        page.evaluate(() => ({
          readyState: document.readyState,
          pathname: location.pathname,
          oldDocumentPresent: Boolean(window.__beforeNavigationCheck),
          title: document.title,
          scrollHeight: document.documentElement.scrollHeight,
        })),
        new Promise((resolve) => setTimeout(() => resolve({evaluationTimedOut: true}), 5000)),
      ]).catch((evaluationError) => ({evaluationError: String(evaluationError)}));
      console.error("Reload diagnostic:", JSON.stringify(diagnostic));
      await withDeadline(
        page.screenshot({ path: path.join(OUT_DIR, "reload-failed.png") }).catch(() => undefined),
        "capture the reload failure screenshot",
        10000,
      );
      throw error;
    }
    await settle(page, 1800);
    check(
      "refresh restores the same conversation",
      await page.evaluate(() => !window.__beforeNavigationCheck) &&
      (await bodyText(page)).includes("e2e ping") &&
        (await page.evaluate(() => window.location.pathname)) === sessionPathname,
    );
    await page.goBack({ waitUntil: "domcontentloaded" });
    await settle(page, 1600);
    check("browser Back returns to the landing page", /最近的对话/.test(await bodyText(page)));
    await page.goForward({ waitUntil: "domcontentloaded" });
    await settle(page, 1600);
    check("browser Forward reopens the same conversation", (await bodyText(page)).includes("e2e ping"));

    // Full-screen selection with a real canvas-backed capture stream. This
    // exercises the browser options as well as video metadata/canvas capture.
    await installCaptureMock(page);
    const shared = await clickButtonText(page, "共享整个屏幕");
    let preview = "";
    for (let i = 0; i < 24; i++) {
      await sleep(500);
      preview = await page.evaluate(() => document.querySelector("video")?.parentElement?.innerText || "");
      if (preview.includes("1280×720")) break;
    }
    const requested = await page.evaluate(() => window.__displayRequests[0] || null);
    check(
      "full-screen picker requests monitor capture",
      shared && requested?.video?.displaySurface === "monitor" && requested.selfBrowserSurface === "exclude" && requested.surfaceSwitching === "exclude",
      JSON.stringify(requested),
    );
    check(
      "panel shows the actual source and native dimensions",
      preview.includes("整个屏幕") && preview.includes("1280×720"),
      preview,
    );
    await clickButtonText(page, "停止共享");
    if (WITH_SCREENSHOT_DIALOG) await checkLiveScreenshotDialog(page, deviceId);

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
      let deleted = false;
      let afterDelete = "";
      for (let i = 0; i < 30; i++) {
        await sleep(500);
        afterDelete = await bodyText(page);
        if (afterDelete.includes("还没有对话") || afterDelete.includes("这场对话已删除")) {
          deleted = true;
          break;
        }
      }
      check(
        "test conversation deleted",
        deleted,
        deleted ? undefined : afterDelete.slice(-500),
      );
      await page.screenshot({ path: path.join(OUT_DIR, "device-after-delete.png") });
    }
    check("no console errors", errors.length === 0, errors.join(" | ") || undefined);
  } finally {
    await withDeadline(browser.close(), "close the isolated browser", 10000).catch(() => {
      const process = browser.process();
      if (process?.exitCode === null) process.kill("SIGKILL");
    });
    await withDeadline(Promise.resolve().then(stop), "stop the isolated dev server", 10000);
  }
}

if (require.main === module) (async () => {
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

module.exports = {
  startDevServer,
  launch,
  installCaptureMock,
  watchErrors,
  clickButtonText,
  settle,
  bodyText,
  check,
  failures: () => failures,
};
