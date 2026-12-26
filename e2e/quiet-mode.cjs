const fs = require("node:fs");
const path = require("node:path");
const { startDevServer, launch, installCaptureMock, watchErrors, clickButtonText, check, failures } = require("./run.cjs");
const live = require("../scripts/live-checks/lib.cjs");
const APP = "http://127.0.0.1:5173/";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openSettings(page) {
  await page.locator('button[aria-label="主动搭话设置"],button[aria-label="安静中，点击设置搭话偏好"]').click();
}

async function changeMode(page, resume = false) {
  await openSettings(page);
  const clicked = await clickButtonText(page, resume ? "恢复主动陪聊" : "让它安静一点");
  check(`quiet control click (${resume ? "resume" : "quiet"})`, clicked);
  await page.waitForFunction((wanted) => document.body.innerText.includes(wanted), { timeout: 15000 }, resume ? "主动搭话 · 开" : "安静中");
}

function countReplies(page) {
  return page.$$eval('[data-remark-kind="reply"]', (rows) => rows.filter((row) => !row.textContent.startsWith("⚠️")).length);
}

async function ask(page, text) {
  const input = await page.locator('input[placeholder*="打字"],textarea[placeholder*="打字"]');
  await input.click();
  await input.fill(text);
  await page.keyboard.press("Enter");
}

(async () => {
  const stop = await startDevServer();
  let browser;
  let page;
  let errors;
  let device;
  let sessionId = null;
  try {
    fs.mkdirSync(path.join(__dirname, ".out"), { recursive: true });
    browser = await launch();
    page = await browser.newPage();
    page.on("console", (message) => {
      if (message.text().startsWith("frame-pair capture")) console.log(message.text());
    });
    errors = watchErrors(page);
    device = `quiet-e2e-${Date.now()}`;
    await page.evaluateOnNewDocument((deviceId) => {
      localStorage.setItem("sidecar_device_id", deviceId);
      localStorage.setItem("sidecar_onboarded", "1");
      localStorage.setItem("sidecar_lang", "zh");
      window.__storageUploads = 0;
      window.__mediaPauses = 0;
      const mediaPause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.pause = function (...args) {
        window.__mediaPauses++;
        return mediaPause.apply(this, args);
      };
      if (window.speechSynthesis) {
        const cancel = window.speechSynthesis.cancel.bind(window.speechSynthesis);
        window.speechSynthesis.cancel = (...args) => { window.__mediaPauses++; return cancel(...args); };
      }
      const nativeFetch = window.fetch;
      window.fetch = new Proxy(nativeFetch, {
        apply(target, self, args) {
          const body = args[1]?.body;
          if (body instanceof Blob && body.type.startsWith("image/")) window.__storageUploads++;
          return Reflect.apply(target, self, args);
        },
      });
    }, device);
    await page.goto(APP, { waitUntil: "networkidle2", timeout: 60000 });
    await page.locator("#nickname").click();
    await page.locator("#nickname").fill("安静验收");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.body.innerText.includes("最近的对话"), { timeout: 15000 });
    check("device login", true);
    check("open chat", await clickButtonText(page, "打字聊天 →"));
    await page.waitForFunction(() => location.pathname.startsWith("/s/"), { timeout: 30000 });
    sessionId = (await page.evaluate(() => location.pathname)).slice(3);
    await page.waitForFunction(() => document.body.innerText.includes("共享整个屏幕"), { timeout: 30000 });
    const speechBefore = await page.evaluate(() => window.__mediaPauses);
    await changeMode(page);
    const speechAfter = await page.evaluate(() => window.__mediaPauses);
    check("quiet button cancels active or queued speech", speechAfter > speechBefore, `${speechBefore} → ${speechAfter}`);
    await ask(page, "安静点");
    await page.waitForFunction(() => document.querySelectorAll('[data-remark-kind="control"]').length > 0, { timeout: 15000 });
    await ask(page, "请只回答：直接提问也能正常回答。用一句中文回答。");
    await page.waitForFunction(() => document.querySelectorAll('[data-remark-kind="reply"]').length > 0, { timeout: 45000 });
    check("direct question receives a reply while quiet", await countReplies(page) > 0);
    await installCaptureMock(page);
    check("start synthetic screen sharing", await clickButtonText(page, "共享整个屏幕"));
    await page.waitForFunction(() => typeof window.__setCaptureColor === "function" && [...document.querySelectorAll('video')].some((video) => video.videoWidth > 0), { timeout: 30000 });
    check("5s auto-capture is selectable", await clickButtonText(page, "5s"));
    await page.waitForFunction(async (id) => {
      const lib = await import("/src/lib/frameBuffer.ts");
      return lib.frameCacheFor(id).pair().current !== null;
    }, { timeout: 10000 }, sessionId);
    console.log("capture-runtime-state", await page.evaluate(async (id) => {
      const lib = await import("/src/lib/frameBuffer.ts");
      const pair = lib.frameCacheFor(id).pair();
      return { track: window.__captureTrack?.readyState, stopVisible: document.body.innerText.includes("停止共享"), hasCurrentFrame: Boolean(pair.current), hasPreviousFrame: Boolean(pair.previous) };
    }, sessionId));
    const quietUploadBefore = await page.evaluate(() => window.__storageUploads);
    await page.evaluate(() => window.__setCaptureColor("#111827"));
    const quietFrames = await live.client.query(live.fn("sidecar:listSnapshots"), { sessionId });
    const quietFrameCount = quietFrames.length;
    await sleep(6500);
    check("a real frame change creates no automatic images in quiet mode",
      (await live.client.query(live.fn("sidecar:listSnapshots"), { sessionId })).length === quietFrameCount);
    check("a real frame change causes zero image uploads in quiet mode", await page.evaluate((count) => window.__storageUploads === count, quietUploadBefore));
    await page.evaluate(() => window.__setCaptureText("EXPLICIT_REQUEST_17"));
    await sleep(650);
    check("manual look control remains available during quiet mode", await clickButtonText(page, "让它看一眼"));
    const manualFrames = await live.waitFor(async () => {
      const rows = await live.client.query(live.fn("sidecar:listSnapshots"), { sessionId });
      return rows.length > quietFrameCount ? rows : null;
    }, { tries: 20, every: 750 });
    const manualCurrent = manualFrames?.[0];
    const manualPrevious = manualCurrent?.previousSnapshotId
      ? manualFrames.find((item) => item._id === manualCurrent.previousSnapshotId)
      : null;
    const manualDelta = manualCurrent && manualPrevious ? manualCurrent.takenAt - manualPrevious.takenAt : null;
    check("manual look stores a real ordered pair", Boolean(manualDelta > 0 && manualDelta <= 2500), `gap=${manualDelta}`);
    await page.evaluate(() => window.__setCaptureColor("#111827"));
    await sleep(750);
    await page.evaluate(() => window.__setCaptureText("ORANGE_TRIANGLE_17"));
    await sleep(650);
    // Source updates and 5 fps synthetic media ensure this is not two captures
    // of identical pixels, which are legitimately collapsed to one by design.
    await page.waitForFunction(() => window.__captureSequence?.() >= 3, { timeout: 10000 });
    const beforeVisualUploads = await page.evaluate(() => window.__storageUploads);
    await ask(page, "请读取当前屏幕白色测试框里的大写英文，只回答那段英文。");
    await page.waitForFunction(() => [...document.querySelectorAll('[data-remark-kind="reply"]')]
      .some((row) => row.textContent?.includes("ORANGE_TRIANGLE_17")), { timeout: 45000 });
    const uploadsForVisualQuestion = await page.evaluate((before) => window.__storageUploads - before, beforeVisualUploads);
    check("a genuinely changing screen uploads two request-scoped frames", uploadsForVisualQuestion === 2,
      `uploads=${uploadsForVisualQuestion}`);
    const visualText = await page.$$eval('[data-remark-kind="reply"]', (rows) => rows.map((row) => row.textContent || ""));
    const answerSawFrame = visualText.some((text) => text.includes("ORANGE_TRIANGLE_17"));
    check("the real model reads text that exists only on the latest frame", answerSawFrame, visualText.at(-1));
    const snapshots = await live.client.query(live.fn("sidecar:listSnapshots"), { sessionId });
    const newest = snapshots[0];
    const previous = newest?.previousSnapshotId ? snapshots.find((item) => item._id === newest.previousSnapshotId) : null;
    const delta = newest && previous ? newest.takenAt - previous.takenAt : null;
    check("newer explicit frames retain valid timing", delta !== null && delta > 0 && delta <= 2500, `gap=${delta}`);
    check("pause local capture", await clickButtonText(page, "暂停看屏"));
    const pausedSource = await page.evaluate(async (id) => {
      const { readSharedFramePair } = await import("/src/lib/frameBuffer.ts");
      return await readSharedFramePair(id);
    }, sessionId);
    check("paused sharing cannot return an old cached image", pausedSource === null);
    // Close the page, then reopen this exact conversation in the same browser.
    // Auth and the preference are persisted outside the old page and the synthetic
    // capture is intentionally destroyed, rather than preserving inert mock globals.
    const reopenUrl = page.url();
    const oldPage = await browser.pages();
    if (!oldPage.includes(page)) throw new Error("The tested page disappeared before reopen");
    const restoredPage = await browser.newPage();
    await restoredPage.evaluateOnNewDocument((deviceId) => {
      localStorage.setItem("sidecar_device_id", deviceId);
      localStorage.setItem("sidecar_onboarded", "1");
      localStorage.setItem("sidecar_lang", "zh");
    }, device);
    errors = watchErrors(restoredPage);
    await page.close({ runBeforeUnload: false });
    page = restoredPage;
    await page.goto(reopenUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForFunction(() => document.body?.innerText.includes("安静中"), { polling: 200, timeout: 45000 });
    check("quiet preference survives reopening the app session", true);
    await changeMode(page, true);
    check("explicit resume restores proactive companionship", true);
    check("browser console has no application errors", errors.length === 0, errors.join(" | ") || undefined);
  } catch (error) {
    console.error("Original browser failure:", error?.stack || error);
    try {
      await page.screenshot({ path: path.join(__dirname, ".out", "quiet-failure.png"), fullPage: true });
      console.log("Failure controls:", await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => ({ text: button.textContent?.trim(), aria: button.getAttribute("aria-label"), width: button.getBoundingClientRect().width }))));
      console.log("Failure page:", await page.evaluate(() => ({ width: innerWidth, text: document.body.innerText.slice(0, 1800) })));
      console.log("Browser errors:", errors);
      const owner = await live.client.query(live.fn("users:getByDevice"), { deviceId: device });
      console.log("Quiet diagnostic:", { mode: owner?.attentionMode, version: owner?.attentionVersion });
    } catch (diagnosticError) {
      console.error("Browser diagnostic failed:", String(diagnosticError));
    }
    check("quiet browser test error", false, String(error));
  } finally {
    if (sessionId) {
      const result = live.cleanup(sessionId);
      check("conversation cleanup", result.ok, result.err || result.out);
    }
    if (browser) await browser.close();
    stop();
    console.log(failures() === 0 ? "QUIET E2E OK" : "QUIET E2E FAILED");
    process.exit(failures() === 0 ? 0 : 1);
  }
})();
