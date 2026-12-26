/** A visual pass's silence must agree with whether the user actually requested it. */
export function screenSpeech(
  parsed: { skip?: boolean; remark?: string; activity?: string },
  explicit: boolean,
): string | null {
  if (parsed.skip) {
    if (!explicit) return null;
    return parsed.activity
      ? `我看到你现在${parsed.activity}。你想让我具体看哪一部分？`
      : "我已经看到这屏了。你想让我帮你看哪一部分？";
  }
  if (parsed.remark?.trim()) return parsed.remark;
  return explicit ? "我已经读到了这屏。你想让我帮你看哪一部分？" : null;
}
