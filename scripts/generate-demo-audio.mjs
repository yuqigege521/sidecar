// Build the prerecorded public WAV files for the three scripted demos.
// Run explicitly, not on app start or in CI: `node scripts/generate-demo-audio.mjs`.
// Uses the existing AssemblyAI-backed speech action, fixed public dialogue, and
// no userId. TTS cache hits avoid repeating synthesis charges. Actual byte
// downloads and file headers are checked before the manifest is written.

import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scenarios = JSON.parse(await readFile(resolve(ROOT, "src/ui/demoScenarios.json"), "utf8"));
const { client, fn } = await import("./live-checks/lib.cjs");
const languages = ["zh", "en"];
const voices = {
  agent: { zh: "aai-hongbin", en: "aai-selena" },
  user: { zh: "aai-selena", en: "aai-montgomery" },
};

if (!Array.isArray(scenarios) || scenarios.length !== 3) throw new Error("Expected three demo scenarios");
const paths = new Set();
const records = [];
const outputDir = resolve(ROOT, "public/demo");
await mkdir(outputDir, { recursive: true });

for (const scene of scenarios) {
  if (!/^[a-z][a-z0-9-]*$/.test(scene.id)) throw new Error(`Invalid scene id: ${scene.id}`);
  if (!Array.isArray(scene.steps) || scene.steps.length === 0) throw new Error(`No steps: ${scene.id}`);
  for (const lang of languages) {
    for (let index = 0; index < scene.steps.length; index++) {
      const step = scene.steps[index];
      if (step.who !== "agent" && step.who !== "user") throw new Error(`Invalid speaker: ${scene.id}`);
      const text = step.text[lang]?.trim();
      if (!text) throw new Error(`Missing ${lang} line: ${scene.id}/${index}`);
      const filename = `${scene.id}-${String(index + 1).padStart(2, "0")}-${lang}.wav`;
      if (paths.has(filename)) throw new Error(`Duplicate asset: ${filename}`);
      paths.add(filename);
      const voiceId = voices[step.who][lang];
      const result = await client.action(fn("tts:speak"), {
        text,
        voiceId,
        language: lang === "en" ? "english" : "chinese",
      });
      if (!result.url) throw new Error(`No audio URL: ${filename}`);
      // A separate API key must never be written to source or logged here.
      const response = await fetch(result.url, { signal: AbortSignal.timeout(25_000) });
      if (!response.ok) throw new Error(`Audio download ${response.status}: ${filename}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 1024 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
        throw new Error(`Invalid or empty WAV: ${filename}`);
      }
      await writeFile(join(outputDir, filename), bytes);
      records.push({
        file: `/demo/${filename}`,
        lang,
        speaker: step.who,
        voiceId: result.voiceId,
        text,
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      console.log(`prepared ${filename}: ${bytes.length} bytes${result.cached ? " (cached)" : ""}`);
      // Sequential fixed dialogue keeps this batch inside existing TTS budgets.
      await new Promise((resolveWait) => setTimeout(resolveWait, 1000));
    }
  }
}

await writeFile(resolve(outputDir, "manifest.json"), `${JSON.stringify({ version: 1, clips: records }, null, 2)}\n`);
console.log(`DEMO AUDIO READY: ${records.length} validated WAV files, ${records.reduce((sum, record) => sum + record.bytes, 0)} bytes.`);
