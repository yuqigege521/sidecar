// Actual browser/WAV checks for the scroll-triggered, once-per-load demo.
// A page-only policy adapter verifies the blocked path, then a real click lets
// native playback proceed. No fake play-ended events or microphone are used.
const fs = require("node:fs");
const path = require("node:path");
const { launch, startDevServer, watchErrors } = require("./run.cjs");
const live = process.argv.includes("--live");
const url = live ? "https://outgoing-mouse-31.convex.site/" : "http://127.0.0.1:5173/";
const out = path.join(__dirname, ".out");
const requireTrue = (value, message) => { if (!value) throw new Error(message); };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  let stop = async () => {};
  let browser;
  try {
    if (!live) stop = await startDevServer();
    browser = await launch();
    let page = await browser.newPage();
    let errors = watchErrors(page);
    await page.setViewport({ width: 1360, height: 720 });
    const instrument = async (target) => {
      await target.evaluateOnNewDocument(() => {
      window.__demoMicCalls = 0;
      window.__demoAudioUnlocked = false;
      const nativePlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (!window.__demoAudioUnlocked) {
          return Promise.reject(new DOMException("A user gesture is required", "NotAllowedError"));
        }
        return nativePlay.call(this);
      };
      // The real click adapter changes only the simulated browser policy.
      // Playback is still delegated to the real HTMLAudioElement.
      window.addEventListener("click", () => { window.__demoAudioUnlocked = true; }, { once: true, capture: true });
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = () => {
          window.__demoMicCalls++;
          return Promise.reject(new Error("Demo must not request the microphone"));
        };
      }
    });
    };
    await instrument(page);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-phase="idle"]', { timeout: 45000 });
    requireTrue(await page.$eval("audio", a => a.paused && a.preload === "none"), "Idle audio should not play/download eagerly");
    await page.waitForFunction(() => document.querySelector("#demo-showcase .min-h-72")?.getBoundingClientRect().top > innerHeight, { polling: 100 });
    console.log("PASS demo starts paused outside the viewport");

    let unlockCount = 0;
    const allowIfBlocked = async () => {
      await page.waitForFunction(() => {
        const root = document.querySelector("#demo-showcase");
        const audio = document.querySelector("audio");
        return root?.dataset.phase === "blocked"
          || (audio && !audio.paused && audio.currentTime > 0.05 && audio.duration > 0);
      }, { polling: 100, timeout: 45000 });
      if (await page.$('#demo-showcase[data-phase="blocked"] [data-demo-control]')) {
        await page.click("[data-demo-control]");
        unlockCount++;
      }
    };
    const playFile = async (file) => {
      await page.waitForFunction((expected) => {
        const audio = document.querySelector("audio");
        return audio?.currentSrc.endsWith(expected) && !audio.paused && audio.currentTime > 0.05 && audio.duration > 0;
      }, { polling: 100, timeout: 45000 }, file);
      return page.$eval("audio", a => ({ src: a.currentSrc, time: a.currentTime, duration: a.duration }));
    };
    await page.evaluate(() => document.querySelector("#demo-showcase")?.scrollIntoView({ block: "center" }));
    await allowIfBlocked();
    for (let index = 0; index < 5; index++) {
      const file = `/demo/exam-${String(index + 1).padStart(2, "0")}-zh.wav`;
      const metadata = await playFile(file);
      requireTrue(await page.$eval("#demo-showcase", (el, expected) => el.dataset.step === String(expected) && el.dataset.phase === "playing", index), `Wrong active scene/step: ${file}`);
      console.log(`REAL AUDIO ${index + 1}/5: ${metadata.duration}s, progress=${metadata.time}s`);
      if (index === 0) {
        await page.$eval("#demo-showcase", el => el.scrollIntoView({ block: "start" }));
        await page.waitForFunction(() => getComputedStyle(document.querySelector("[data-demo-reveal]")).opacity === "1", { polling: 100 });
        await page.screenshot({ path: path.join(out, "audio-demo-automatic.png") });
      }
      if (index === 0) {
        await page.waitForFunction(() => document.querySelector("#demo-showcase")?.dataset.phase === "paused" || document.querySelector('[data-demo-loading]'), { polling: 100, timeout: 30000 });
        console.log("PASS visible waiting indicator after the first recording");
      }
      if (index < 4) {
        await page.waitForFunction((next) => {
          const audio = document.querySelector("audio");
          const root = document.querySelector("#demo-showcase");
          return root?.dataset.step === String(next) && audio && !audio.paused && audio.currentTime > 0.03;
        }, { polling: 100, timeout: 45000 }, index + 1);
      } else {
        await page.waitForFunction(() => document.querySelector('#demo-showcase[data-phase="finished"]'), { polling: 100, timeout: 45000 });
      }
    }
    requireTrue(await page.$eval("#demo-showcase", el => el.querySelectorAll("[data-demo-message]").length === 5), "All five messages must remain in the chat");
    console.log("PASS all five messages auto-advanced with loading gaps; no per-line button clicks");
    await page.$eval("#demo-showcase", el => el.scrollIntoView({ block: "start" }));
    const frame = await page.$("#demo-showcase");
    await frame.screenshot({ path: path.join(out, "audio-demo-desktop.png") });

    await page.evaluate(() => {
      const action = [...document.querySelectorAll("button")].find(button => button.textContent?.includes("去试试真实对话"));
      if (!(action instanceof HTMLButtonElement)) throw new Error("No completed-story conversation handoff");
      action.click();
    });
    if (!live) requireTrue(await page.evaluate(() => document.activeElement?.id === "nickname"), "Local handoff must focus the nickname");
    else {
      const target = await page.waitForFunction(() => {
        const nickname = document.querySelector("#nickname");
        if (nickname && document.activeElement === nickname) return true;
        return !location.hostname.endsWith(".convex.site") && location.protocol === "https:";
      }, { timeout: 30000 });
      requireTrue(await target.jsonValue(), "Live handoff must follow the actual sign-in path");
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#demo-showcase");
    }
    console.log("PASS finished-story handoff follows the real local/online entry without using its microphone");

    await page.click('[data-scene-id="trip"]');
    await playFile("/demo/trip-01-zh.wav");
    await page.click('[data-demo-control]');
    await page.$eval("audio", audio => audio.pause());
    await page.waitForFunction(() => document.querySelector("#demo-showcase")?.dataset.phase === "paused", { polling: 100 });
    await page.focus('[data-scene-id="quiet"]');
    await page.keyboard.press("Enter");
    await playFile("/demo/quiet-01-zh.wav");
    await page.click('[data-demo-control]');
    await page.$eval("audio", audio => audio.pause());
    console.log("PASS selecting other scenarios and pausing remain functional");
    await page.$eval("details", details => { details.open = true; });
    requireTrue(await page.evaluate(() => document.body.innerText.includes("完整文字稿")), "A complete independent transcript must be available");

    await page.evaluate(() => localStorage.setItem("sidecar_lang", "en"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#demo-showcase", { timeout: 30000 });
    await page.evaluate(() => document.querySelector("#demo-showcase")?.scrollIntoView({ block: "center" }));
    await allowIfBlocked();
    await playFile("/demo/exam-01-en.wav");
    requireTrue(await page.$eval("#demo-showcase", el => el.dataset.step === "0" && el.dataset.visibleCount === "1"), "Reload must restart the dialogue, not resume the old count");
    console.log("PASS English recording and reset on refresh");

    requireTrue(errors.length === 0, errors.join(" | "));
    await page.close();
    page = await browser.newPage();
    errors = watchErrors(page);
    await instrument(page);
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.bringToFront();
    await page.waitForSelector("#demo-showcase");
    await page.$eval("#demo-showcase", el => el.scrollIntoView({ block: "center" }));
    await allowIfBlocked();
    await playFile("/demo/exam-01-en.wav");
    await page.$eval("#demo-showcase", el => el.scrollIntoView({ block: "start" }));
    await page.waitForFunction(() => {
      const el = document.querySelector("#demo-showcase");
      if (!el || document.documentElement.scrollWidth > innerWidth + 1) return false;
      const rect = el.getBoundingClientRect();
      const visibleHeight = Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top);
      if (rect.top < -8 || visibleHeight < 200 || rect.width < 250) return false;
      const panel = el.querySelector("[data-demo-reveal]");
      const message = el.querySelector("[data-demo-message]");
      if (!panel || !message || Number(getComputedStyle(panel).opacity) !== 1 || Number(getComputedStyle(message).opacity) !== 1) return false;
      const messageRect = message.getBoundingClientRect();
      if (messageRect.bottom <= 0 || messageRect.top >= innerHeight) return false;
      for (let parent = el; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.visibility !== "visible" || Number(style.opacity) !== 1) return false;
      }
      return true;
    }, { polling: 100, timeout: 10000 }).catch(async (error) => {
      console.error("MOBILE FAILURE STATE", await page.evaluate(() => {
        const root = document.querySelector("#demo-showcase");
        const ancestors = [];
        for (let element = root; element; element = element.parentElement) {
          const style = getComputedStyle(element);
          ancestors.push({ tag: element.tagName, className: element.className, opacity: style.opacity, visibility: style.visibility, animation: style.animation });
        }
        return { viewport: [innerWidth, innerHeight], scrollY, scrollWidth: document.documentElement.scrollWidth, rect: root?.getBoundingClientRect().toJSON(), phase: root?.dataset.phase, ancestors };
      }));
      throw error;
    });
    await page.screenshot({ path: path.join(out, "audio-demo-mobile.png") });
    const layout = await page.$eval("#demo-showcase", el => {
      const rect = el.getBoundingClientRect();
      return { top: rect.top, width: rect.width, height: rect.height, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    requireTrue(layout.top > -8 && layout.width > 250 && layout.height > 200 && layout.overflow <= 1, `Invisible/overflowing mobile demo: ${JSON.stringify(layout)}`);
    requireTrue(await page.evaluate(() => window.__demoMicCalls === 0), "Microphone was requested by the demo");
    requireTrue(errors.length === 0, errors.join(" | "));
    console.log(`PASS visible mobile chat, zero microphone calls; one-click audio unlocks=${unlockCount}`);
    console.log(`AUTOMATIC DEMO E2E OK: ${url}`);
  } finally {
    if (browser) await browser.close();
    await stop();
  }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
