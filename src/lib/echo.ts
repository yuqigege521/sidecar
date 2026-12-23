// Self-echo detection for hands-free voice chat: while the agent speaks through
// the speakers, the open microphone can pick its own voice up and send it back
// as if the user had said it. These helpers decide when a finalized transcript
// is just that.

/** Lowercase, strip whitespace and punctuation so transcripts compare cleanly. */
export function normalizeSpeech(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

/**
 * True when `transcript` looks like a re-transcription of `spoken` (the
 * agent's own last line): one contains the other, or ≥80% of its characters
 * appear in the spoken text.
 */
export function looksLikeEcho(transcript: string, spoken: string): boolean {
  const t = normalizeSpeech(transcript);
  const s = normalizeSpeech(spoken);
  if (!t || !s) return false;
  if (s.includes(t) || t.includes(s)) return true;
  const chars = Array.from(t);
  if (chars.length < 2) return false;
  const set = new Set(Array.from(s));
  const hit = chars.filter((ch) => set.has(ch)).length;
  return hit / chars.length >= 0.8;
}
