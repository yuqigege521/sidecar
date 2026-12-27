// Real-browser checks of the prerecorded demo: no autoplay, real WAV progress,
// deliberate continues, no overlapping clips, transcript fallback and handoff.
const fs = require("node:fs");
const path = require("node:path");
const { launch, startDevServer, watchErrors } = require("./run.cjs");

const live = process.argv.includes("--live");
const url = live ? "https://outgoing-mouse-31.convex.site/" : "http://127.0.0.1:5173/";
const outDir = path.join(__dirname, ".out");
const assert = (condition, message) => { if (!condition) throw new Error(message); };

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  let stop = async () => {};
  let browser;
  const startedAt = Date.now();
  const progressLog = [];
  try {
    if (!live) stop = await startDevServer();
    browser = await launch();
    const page = await browser.newPage();
    const errors = watchErrors(page);
    const audioRequests = [];
    page.on("request", (request) => { if (request.url().endsWith(".wav")) audioRequests.push(request.url()); });
    await page.setViewport({ width: 1360, height: 1000 });
    await page.evaluateOnNewDocument(() => {
      window.__demoMicCalls = 0;
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = () => {
          window.__demoMicCalls++;
          return Promise.reject(new Error("Microphone must not be used by this demo"));
        };
      }
    });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector("#demo-showcase", { timeout: 30000 });
    const initial = await page.evaluate(() => ({
      paused: document.querySelector("audio")?.paused,
      preload: document.querySelector("audio")?.preload,
      src: document.querySelector("audio")?.getAttribute("src"),
      micCalls: window.__demoMicCalls,
      requests: performance.getEntriesByType("resource").filter((item) => item.name.endsWith(".wav")).length,
    }));
    assert(initial.paused === true && initial.preload === "none", "Audio must be paused with preload=none");
    assert(initial.src === "/demo/exam-01-zh.wav", `Initial source was ${initial.src}`);
    assert(initial.micCalls === 0, "Demo requested the microphone without a user action");
    assert(audioRequests.length === 0, `Eager audio downloaded: ${audioRequests.join(", ")}`);
    console.log("PASS no autoplay or initial audio download; microphone untouched", initial);

    await page.click('[data-scene-id="exam"]');
    await page.waitForFunction(() => {
      const player = document.querySelector("audio");
      return player && player.currentTime > 0 && !player.paused && player.duration > 0;
    }, { timeout: 30000 });
    for (let step = 0; step < 5; step++) {
      const expected = `/demo/exam-${String(step + 1).padStart(2, "0")}-zh.wav`;
      await page.waitForFunction((clip) => {
        const player = document.querySelector("audio");
        return player?.currentSrc.endsWith(clip) && player.currentTime > 0 && !player.paused && player.duration > 0;
      }, { timeout: 45000 }, expected);
      const current = await page.$eval("audio", (player) => ({ src: player.currentSrc, duration: player.duration, time: player.currentTime }));
      assert(current.src.endsWith(expected), `Wrong clip ${step}: ${current.src}`);
      assert(current.time > 0 && current.duration > 0, `No real WAV progress for ${expected}`);
      console.log(`Playing ${expected} (${current.duration}s)`);
      if (step === 0) {
        await page.screenshot({ path: path.join(outDir, "audio-demo-playing.png") });
      }
      await page.waitForFunction((next) => {
        const root = document.querySelector("#demo-showcase");
        const player = document.querySelector("audio");
        return player?.paused && root?.dataset.step === String(Math.min(next, 4)) && root?.dataset.playing === "false";
      }, { timeout: 45000, polling: 100 }, step + 1);
      if (step < 4) {
        await page.waitForFunction((next) => document.querySelector("#demo-showcase")?.dataset.step === String(next), {}, step + 1);
        assert(await page.$eval("audio", (player) => player.paused), `Next clip should wait after ${expected}`);
        assert(await page.$("[data-demo-primary]"), `Missing continue action after ${expected}`);
        await page.click("[data-demo-primary]");
      }
    }
    await page.waitForFunction(() => document.body.innerText.includes("接下来，换成你来说"), { timeout: 10000 });
    assert(await page.evaluate(() => document.body.innerText.includes("公安部互联网交通安全综合服务管理平台")), "Official transport reference missing");
    assert(await page.evaluate(() => document.querySelectorAll("audio").length === 1), "Multiple audio players remain active");
    const finishedElement = await page.$("#demo-showcase");
    await finishedElement.screenshot({ path: path.join(outDir, "audio-demo-desktop.png") });
    await page.evaluate(() => { document.querySelector("#demo-showcase")?.scrollIntoView({ block: "center" }); });
    await page.evaluate(() => {
      const action = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("去试试真实对话"));
      if (!(action instanceof HTMLButtonElement)) throw new Error("Missing real-conversation handoff");
      action.click();
    });
    if (!live) {
      assert(await page.evaluate(() => document.activeElement?.id === "nickname"), "Handoff did not focus the local trial nickname input");
    } else {
      // The production handler intentionally enters the existing WorkOS
      // sign-in, not the fake nickname assumed by this local-device check.
      const target = await page.waitForFunction(() => {
        if (location.hostname.endsWith(".convex.site")) return false;
        const current = document.querySelector("#nickname");
        if (current && document.activeElement === current) return true;
        return location.protocol === "https:";
      }, { timeout: 30000 });
      assert(await target.jsonValue(), "Live handoff did not leave for the configured sign-in page");
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('#demo-showcase', { timeout: 30000 });
    }
    assert(await page.evaluate(() => window.__demoMicCalls === 0), "Demo used the microphone during playback");
    console.log("PASS five real recordings completed with each next line waiting for the user; official reference and final guide present");

    await page.click('[data-scene-id="trip"]');
    await page.waitForFunction(() => { const player = document.querySelector("audio"); return player && player.currentTime > 0 && !player.paused; }, { timeout: 30000 });
    assert(await page.$eval("audio", (player) => player.currentSrc.endsWith("/demo/trip-01-zh.wav")), "Second scenario did not use its own recording");
    await page.evaluate(() => { const buttons = [...document.querySelectorAll("button")].find((button) => button.textContent.includes("暂停一下")); if (!buttons) throw new Error("No pause control"); buttons.click(); });
    await page.waitForFunction(() => document.querySelector("audio")?.paused, { timeout: 5000 });
    console.log("PASS switching scenes changes the recording and pause works without overlap");

    await page.focus('[data-scene-id="quiet"]');
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => { const player = document.querySelector("audio"); return player && player.currentTime > 0 && !player.paused; }, { timeout: 30000 });
    assert(await page.$eval("audio", (player) => player.currentSrc.endsWith("/demo/quiet-01-zh.wav")), "Keyboard did not play the third scene");
    await page.evaluate(() => { document.querySelector("audio")?.pause(); });
    console.log("PASS keyboard can start an example and pause remains controllable");

    await page.$eval("audio", (player) => player.dispatchEvent(new Event("error")));
    await page.waitForFunction(() => document.body.innerText.includes("音频暂时不可用"), { timeout: 5000 });
    await page.click('[role="status"] button');
    assert(await page.$eval("details", (details) => details.open), "Transcript did not open on an audio failure");
    console.log("PASS playback failure reveals the complete transcript");

    await page.evaluate(() => localStorage.setItem("sidecar_lang", "en"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#demo-showcase", { timeout: 30000 });
    await page.click('[data-scene-id="exam"]');
    await page.waitForFunction(() => { const player = document.querySelector("audio"); return player && player.currentTime > 0 && !player.paused; }, { timeout: 30000 });
    assert(await page.$eval("audio", (player) => player.currentSrc.endsWith("/demo/exam-01-en.wav")), "English UI did not use the English recording");
    await page.evaluate(() => { document.querySelector("audio")?.pause(); });

    await page.setViewport({ width: 390, height: 844 });
    // Load a fresh narrow-screen document. Resizing a long-lived desktop
    // player can leave this headless Chrome painting a stale surface.
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('#demo-showcase');
    await page.evaluate(() => document.getElementById("demo-showcase").scrollIntoView({ block: "start", inline: "nearest" }));
    await page.screenshot({ path: path.join(outDir, "audio-demo-mobile.png") });
    const mobilePosition = await page.evaluate(() => {
      const root = document.getElementById("demo-showcase");
      const box = root?.getBoundingClientRect();
      return box && { top: box.top, width: box.width, height: box.height, title: root?.querySelector("h2")?.textContent, opacity: getComputedStyle(root).opacity };
    });
    // Subpixel scrolling can move the section a few pixels above the viewport.
    // Assert the content itself is rendered, rather than requiring an exact 0px offset.
    assert(mobilePosition && Math.abs(mobilePosition.top) < 8 && mobilePosition.width > 250 && mobilePosition.height > 100 && mobilePosition.opacity === "1" && mobilePosition.title?.includes("Hear a conversation"), `Demo is not visibly laid out on mobile: ${JSON.stringify(mobilePosition)}`);
    const overflow = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: window.innerWidth }));
    assert(overflow.content <= overflow.viewport + 1, `Mobile horizontal overflow: ${JSON.stringify(overflow)}`);
    assert(await page.evaluate(() => window.__demoMicCalls === 0), "A later interaction requested the microphone");
    if (errors.length) throw new Error(errors.join(" | "));
    console.log("PASS English audio, mobile layout and zero microphone requests", { width: overflow.viewport, seconds: Math.round((Date.now() - startedAt) / 1000) });
    console.log(`DEMO E2E OK: ${url}`);
  } finally {
    if (browser) await browser.close();
    await stop();
  }
})().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
