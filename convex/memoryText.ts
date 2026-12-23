// Pure helpers for merging memory lines into prompts. No Convex or Node APIs
// so they can be unit tested with plain vitest.

/**
 * Trim, drop blanks and duplicates (case-insensitive), keep the first
 * occurrence, and cap the result at `limit` lines.
 */
export function mergeMemoryLines(groups: string[][], limit = 30): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const raw of group) {
      const line = String(raw ?? "").trim();
      if (!line) continue;
      const key = line.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(line);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/**
 * Semantic-search hits that are not already part of the always-on memory
 * block, so the prompt doesn't repeat the same fact twice.
 */
export function relatedMemoryLines(
  related: string[],
  existingText: string,
  limit = 8,
): string[] {
  const haystack = existingText.toLowerCase();
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of related) {
    const line = String(raw ?? "").trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key) || haystack.includes(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= limit) break;
  }
  return out;
}
