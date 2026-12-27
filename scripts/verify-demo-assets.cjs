// Verify real public WAV bytes from the local or deployed site, never mocks.
const { createRequire } = require("node:module");
const { createHash } = require("node:crypto");

(async () => {
  const root = createRequire(__dirname + "/manifest.cjs")("../public/demo/manifest.json");
  const base = process.argv[2] || "http://127.0.0.1:5173/";
  for (const clip of root.clips) {
    const response = await fetch(new URL(clip.file, base), { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`${clip.file}: HTTP ${response.status}`);
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.startsWith("audio/wav")) throw new Error(`${clip.file}: ${contentType}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error(`${clip.file}: not a WAV file`);
    }
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash !== clip.sha256) throw new Error(`${clip.file}: audio content differs from its manifest`);
    console.log(`PASS ${clip.file} (${bytes.length} bytes, ${contentType})`);
  }
  console.log(`DEMO ASSETS OK: ${root.clips.length} server-served WAV files matched the generation manifest.`);
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
