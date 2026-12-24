// Pure parsing helpers for model output. No Convex or Node APIs in here so
// they can be unit tested with plain vitest.

/** Parse a JSON object out of model text, tolerating code fences and prose. */
export function tryParseJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  const candidates = [trimmed];
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }
  return null;
}

export function toScore(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(10, value));
  }
  if (typeof value === "string") {
    const match = value.match(/\d+(\.\d+)?/);
    if (match) return Math.max(0, Math.min(10, Number(match[0])));
  }
  return undefined;
}

export function toTags(value: unknown): string[] {
  const clean = (tag: string) => tag.trim().replace(/^#+/, "").slice(0, 8);
  if (Array.isArray(value)) {
    return value
      .filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
      .map(clean)
      .slice(0, 3);
  }
  if (typeof value === "string") {
    return value
      .split(/[,，、#\s]+/)
      .filter((tag) => tag.trim().length > 0)
      .map(clean)
      .slice(0, 3);
  }
  return [];
}

/** Normalized rectangle (0..1 of the screenshot) the remark is pointing at. */
export type FocusBox = { x: number; y: number; w: number; h: number };

/**
 * Read a normalized focus box from model output: clamp to 0..1, keep a
 * minimum size so the circle is still visible, and drop anything unusable.
 */
export function toFocus(value: unknown): FocusBox | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const raw = [record.x, record.y, record.w, record.h];
  if (raw.some((part) => typeof part !== "number" || !Number.isFinite(part))) {
    return undefined;
  }
  const n = raw as number[];
  // Models sometimes answer in percent (0..100): normalise that too.
  const scale = n.some((part) => Math.abs(part) > 1.5) ? 100 : 1;
  const [x0, y0, w0, h0] = n.map((part) => part / scale);
  // A minimum box size keeps the ring readable; the box never leaves 0..1.
  const MIN = 0.05;
  const x = Math.max(0, Math.min(1 - MIN, x0));
  const y = Math.max(0, Math.min(1 - MIN, y0));
  const w = Math.max(MIN, Math.min(1 - x, w0 > 0 ? w0 : MIN));
  const h = Math.max(MIN, Math.min(1 - y, h0 > 0 ? h0 : MIN));
  const round = (part: number) => Math.round(part * 1000) / 1000;
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

/** How a screen line speaks: a question about the screen, a note, or a hint. */
export type RemarkIntent = "ask" | "note" | "hint";

export type RemarkResult = {
  remark: string;
  score?: number;
  tags: string[];
  /** Short label of what the user is doing on screen (e.g. “在玩《英雄联盟》”). */
  activity?: string;
  /** Where on the screen the remark is pointing, if anywhere. */
  focus?: FocusBox;
  /** True when the model chose to say nothing about this screen. */
  skip?: boolean;
  /** 提问 / 搭话 / 提示 — how the friend chose to speak about this screen. */
  intent?: RemarkIntent;
  /** Search query the model wants before it can say something reliable. */
  searchQuery?: string;
  /** Game name recognised on the screen, if any (sedimented as a memory). */
  game?: string;
};

export type PacingRemark = { role: string; text: string; intent?: string | null };

/**
 * How many of the last `limit` agent lines were questions (intent "ask" or a
 * trailing question mark) — the friend should not ask question after question.
 */
export function countRecentAsks(remarks: PacingRemark[], limit = 3): number {
  const agentLines = remarks.filter((remark) => remark.role === "agent");
  const recent = agentLines.slice(-limit);
  return recent.filter(
    (remark) => remark.intent === "ask" || /[?？]\s*$/.test(remark.text.trim()),
  ).length;
}

/** Accept either a JSON object or plain text from the model (screen remarks). */
export function parseRemark(raw: string): RemarkResult {
  const text = raw.trim();
  const parsed = tryParseJson(text);
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const remark =
      typeof record.remark === "string"
        ? record.remark.trim()
        : typeof record.reply === "string"
          ? record.reply.trim()
          : typeof record.text === "string"
            ? record.text.trim()
            : "";
    const activityRaw = cleanNullableText(record.activity);
    const activity = activityRaw ? activityRaw.slice(0, 40) : undefined;
    const focus = toFocus(record.focus);
    // The model may decide this screen isn't worth a remark: {"skip":true}
    // (or a null remark). Nothing gets posted — but the activity label and
    // focus box it did work out are still kept.
    if (record.skip === true || record.remark === null) {
      return {
        remark: "",
        score: undefined,
        tags: [],
        skip: true,
        ...(activity ? { activity } : {}),
        ...(focus ? { focus } : {}),
      };
    }
    const intentRaw =
      typeof record.intent === "string" ? record.intent.trim().toLowerCase() : "";
    const intent: RemarkIntent | undefined =
      intentRaw === "ask" || intentRaw === "hint" || intentRaw === "note"
        ? intentRaw
        : undefined;
    const searchQuery = cleanNullableText(record.searchQuery) ?? undefined;
    const gameRaw = cleanNullableText(record.game);
    const game = gameRaw ? gameRaw.slice(0, 24) : undefined;
    if (remark) {
      return {
        remark,
        score: toScore(record.score),
        tags: toTags(record.tags),
        ...(activity ? { activity } : {}),
        ...(focus ? { focus } : {}),
        ...(intent ? { intent } : {}),
        ...(searchQuery ? { searchQuery } : {}),
        ...(game ? { game } : {}),
      };
    }
  }
  const stripped = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  return { remark: stripped || "（模型这次没说出话来）", score: undefined, tags: [] };
}

export type ExtractedMemory = { text: string; kind: "fact" | "event" | "preference" };
export type ChatOutput = {
  reply: string;
  searchQuery: string | null;
  memories: ExtractedMemory[];
  followUp: string | null;
  /** Where on the newest screenshot the reply is pointing, if anywhere. */
  focus?: FocusBox;
};

export function normalizeKind(value: unknown): ExtractedMemory["kind"] {
  return value === "event" || value === "preference" ? value : "fact";
}

export function cleanNullableText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return null;
  return trimmed;
}

export function parseChatOutput(raw: string): ChatOutput {
  const parsed = tryParseJson(raw.trim());
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const reply =
      typeof record.reply === "string"
        ? record.reply.trim()
        : typeof record.remark === "string"
          ? record.remark.trim()
          : "";
    const memories: ExtractedMemory[] = Array.isArray(record.memories)
      ? record.memories.flatMap((item): ExtractedMemory[] => {
          if (typeof item === "string" && item.trim()) {
            return [{ text: item.trim().slice(0, 200), kind: "fact" }];
          }
          if (item && typeof item === "object") {
            const recordItem = item as Record<string, unknown>;
            if (typeof recordItem.text === "string" && recordItem.text.trim()) {
              return [
                {
                  text: recordItem.text.trim().slice(0, 200),
                  kind: normalizeKind(recordItem.kind),
                },
              ];
            }
          }
          return [];
        })
      : [];
    const focus = toFocus(record.focus);
    if (reply) {
      return {
        reply,
        searchQuery: cleanNullableText(record.searchQuery),
        memories: memories.slice(0, 5),
        followUp: cleanNullableText(record.followUp),
        ...(focus ? { focus } : {}),
      };
    }
  }
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  return {
    reply: stripped || "（模型这次没说出话来）",
    searchQuery: null,
    memories: [],
    followUp: null,
  };
}

export function parseSummary(raw: string): { text: string; score?: number } {
  const text = raw.trim();
  const parsed = tryParseJson(text);
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const headline = typeof record.headline === "string" ? record.headline.trim() : "";
    const highlights = Array.isArray(record.highlights)
      ? record.highlights.filter((item): item is string => typeof item === "string")
      : [];
    const advice = typeof record.advice === "string" ? record.advice.trim() : "";
    if (headline || advice || highlights.length > 0) {
      const lines = [
        headline || "",
        ...highlights.map((item) => `• ${item}`),
        advice ? `建议：${advice}` : "",
      ].filter(Boolean);
      return { text: lines.join("\n"), score: toScore(record.overallScore) };
    }
  }
  const stripped = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  return { text: stripped || "这场就这么结束了。", score: undefined };
}

/* ---------- streaming helpers (partial JSON from streamText) ---------- */

/** Decode a JSON string literal that starts at `raw[start]` (a `"`). */
function readJsonString(raw: string, start: number): { value: string; complete: boolean } {
  let out = "";
  let i = start + 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') return { value: out, complete: true };
    if (ch === "\\") {
      const next = raw[i + 1];
      if (next === undefined) break; // escape cut off mid-stream
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === "u") {
        const hex = raw.slice(i + 2, i + 6);
        if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) break;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else {
        out += next;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return { value: out, complete: false };
}

/**
 * While a JSON object is still streaming in, read the decoded prefix of the
 * string value of `key` (null when the key hasn't appeared yet).
 */
export function partialJsonString(raw: string, key: string): string | null {
  const re = new RegExp(`"${key}"\\s*:\\s*"`);
  const m = re.exec(raw);
  if (!m) return null;
  return readJsonString(raw, m.index + m[0].length - 1).value;
}

export type PartialSearchDecision = "pending" | "none" | "search";

/**
 * Decide, from partial chat JSON, whether the model wants a web search before
 * its reply is complete. "pending" means the field hasn't arrived (or is still
 * being written), so the caller should not speak any draft reply yet.
 */
export function partialSearchDecision(raw: string): PartialSearchDecision {
  const m = /"searchQuery"\s*:\s*/.exec(raw);
  if (!m) return "pending";
  const rest = raw.slice(m.index + m[0].length);
  if (rest.startsWith("null")) return "none";
  if (rest.startsWith('"')) {
    const s = readJsonString(rest, 0);
    if (!s.complete) return "pending";
    const value = s.value.trim().toLowerCase();
    // The model sometimes writes the word null inside a string; treat it
    // like the JSON null (same leniency as cleanNullableText).
    return value && value !== "null" && value !== "none" ? "search" : "none";
  }
  return "pending";
}

/**
 * The longest prefix of `text` that ends on a sentence boundary — what is
 * safe to speak while the rest of the reply is still being generated.
 */
export function sentencePrefix(text: string): string {
  const chars = Array.from(text);
  let end = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if ("。！？!?…；;\n".includes(ch)) {
      let j = i;
      while (j + 1 < chars.length && "。！？!?…".includes(chars[j + 1])) j++;
      while (j + 1 < chars.length && "”’」』）)\"'".includes(chars[j + 1])) j++;
      end = j + 1;
      i = j;
      continue;
    }
    if (ch === ".") {
      const next = chars[i + 1];
      if (next === undefined || next === " " || next === "\n") {
        end = i + 2 <= chars.length && next === " " ? i + 2 : i + 1;
      }
    }
  }
  return chars.slice(0, end).join("");
}
