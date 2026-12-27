const { startDevServer, launch, watchErrors } = require("./run.cjs");
const LIVE = process.argv.includes("--live");
const APP = LIVE ? "https://outgoing-mouse-31.convex.site/" : "http://127.0.0.1:5173/";

async function check({ name, tag, saved, system, expectedLang, expectedText }) {
  const browser = await launch({ headless: true });
  const errors = [];
  let page;
  try {
    page = await browser.newPage();
    errors.push(...watchErrors(page));
    await page.evaluateOnNewDocument(({ saved, system, tag }) => {
      // Controlled browser locale for this isolated test, not the host profile.
      if (tag) {
        Object.defineProperty(navigator, "languages", { configurable: true, get: () => [tag] });
        Object.defineProperty(navigator, "language", { configurable: true, get: () => tag });
      }
      if (saved) localStorage.setItem("sidecar_lang", saved);
      else localStorage.removeItem("sidecar_lang");
      if (system) {
        window.sidecarDesktop = {
          isDesktop: true,
          getSystemLanguages: () => system,
          setLang: () => undefined,
        };
      }
    }, { saved, system, tag });
    await page.goto(APP, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForFunction((expected) => document.body.innerText.includes(expected), { timeout: 15000 }, expectedText);
    const actual = await page.evaluate(() => ({
      htmlLang: document.documentElement.lang,
      navigator: navigator.language,
      bridge: window.sidecarDesktop?.getSystemLanguages?.() ?? null,
    }));
    if (actual.htmlLang !== expectedLang) throw new Error(`${name}: <html lang> was ${actual.htmlLang}, wanted ${expectedLang}`);
    console.log(`PASS ${name}: ${actual.htmlLang}`, actual);
    if (errors.length) throw new Error(`Browser errors: ${errors.join(" | ")}`);
  } catch (error) {
    const diagnostics = page ? await page.evaluate(() => ({
      lang: document.documentElement.lang,
      navigatorLanguage: navigator.language,
      navigatorLanguages: navigator.languages,
      text: document.body?.innerText?.slice(0, 1400),
    })).catch((diagnosticError) => ({ unavailable: String(diagnosticError) })) : "Page was not created";
    console.error(`${name} failed`, { expectedLang, expectedText, diagnostics, errors });
    throw error;
  } finally {
    await browser.close();
  }
}

(async () => {
  const stop = LIVE ? () => undefined : await startDevServer();
  try {
    await check({
      name: "browser preference defaults to English", tag: "en-GB",
      saved: null, expectedLang: "en", expectedText: "Right by your screen",
    });
    await check({
      name: "browser preference defaults to Chinese", tag: "zh-CN",
      saved: null, expectedLang: "zh-CN", expectedText: "你的屏幕旁",
    });
    await check({
      name: "manual language choice wins over browser locale", tag: "en-GB", saved: "zh",
      expectedLang: "zh-CN", expectedText: "你的屏幕旁",
    });
    await check({
      name: "desktop system preference wins over browser fallback (simulated bridge)", tag: "zh-CN",
      system: ["en-US"], saved: null, expectedLang: "en", expectedText: "Right by your screen",
    });
  } finally {
    stop();
  }
  console.log(`LOCALE E2E OK: ${APP} — controlled navigator and desktop bridge fixtures; host locale unchanged.`);
})().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
