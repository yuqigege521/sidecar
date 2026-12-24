// Reply-language handling for the model prompts: the persona prompts are
// written in Chinese, but a user who switched the interface to English should
// get English answers — and memories / transcripts phrased in English too.
// A plain module (no Convex or Node APIs) so action files and tests can import
// it safely.

/**
 * Append an English-reply directive to a system prompt when the user's UI
 * language is "en". Any other language leaves the prompt untouched.
 */
export function withLanguage(system: string, lang?: string | null): string {
  if (lang !== "en") return system;
  return `${system}\n\nIMPORTANT: The user has set the interface language to English. Write everything you say to the user in natural, casual English (never Chinese), and write memory items in English too — while keeping the JSON keys and format exactly as specified.`;
}

/** True when the given language wants English replies. */
export function wantsEnglish(lang?: string | null): boolean {
  return lang === "en";
}
