// Sentence splitting for spoken replies: the feed speaks long answers
// sentence by sentence so the first sentence starts playing sooner.

/**
 * Split a reply into speakable sentences, keeping end punctuation. Handles
 * Chinese and Latin punctuation plus newlines; the inputs are short (one or
 * two lines), so this stays a simple scan.
 */
export function splitSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts: string[] = [];
  let current = "";
  const push = () => {
    const sentence = current.trim();
    if (sentence) parts.push(sentence);
    current = "";
  };
  const chars = Array.from(trimmed);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    current += ch;
    if ("。！？!?…；;\n".includes(ch)) {
      // Group runs like “……” or “!?” into one break.
      while (
        i + 1 < chars.length &&
        "。！？!?…".includes(chars[i + 1])
      ) {
        current += chars[++i];
      }
      // Keep closing quotes/brackets with the sentence they end.
      while (i + 1 < chars.length && "”’」』）)\"'".includes(chars[i + 1])) {
        current += chars[++i];
      }
      push();
      continue;
    }
    if (ch === ".") {
      const next = chars[i + 1];
      // "1.5", "e.g" or a trailing dot shouldn't split; ". " or end does.
      if (next === undefined || next === " " || next === "\n") {
        push();
        if (next === " ") i++;
      }
    }
  }
  push();
  return parts;
}
