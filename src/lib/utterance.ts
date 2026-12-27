// Voice endpointing: AssemblyAI can finalize a turn at a natural pause, which
// does not necessarily mean the user's whole thought is finished. Keep related
// turns together briefly instead of sending each fragment to the model.

import { normalizeSpeech } from "./echo";

/** Noises/backchannels that should never become a standalone new question. */
const LONE_FILLERS = new Set([
  "嗯", "嗯嗯", "嗯哼", "呃", "呃呃", "额", "额额", "额嗯", "唔",
  "hmm", "hm", "uh", "uhh", "um", "umm", "erm", "eh",
]);

export function isLoneFiller(text: string): boolean {
  return LONE_FILLERS.has(normalizeSpeech(text));
}

/** Consecutive finalized turns are separate chunks of the same utterance. */
export function joinTurnTexts(fragments: string[]): string {
  return fragments.map((text) => text.trim()).filter(Boolean).join(" ");
}

export type SpeechWord = { text: string; start: number; end: number; confidence: number };

export type VoiceTurn = {
  order: number;
  text: string;
  final: boolean;
  /** Provider word evidence, not a guessed duration or confidence. */
  words?: SpeechWord[];
};

/** Connected short acknowledgements that still deserve a substantive answer. */
export function isShortAcknowledgement(text: string): boolean {
  const value = normalizeSpeech(text).replace(/\s+/g, "").toLowerCase();
  return /^(是|是的|是的是的|对|对的|没错|是呢|好|好的|可以|okay|ok|yes|yeah)$/.test(value);
}

/**
 * AssemblyAI's VAD detects speech, not semantic intent. A lone acknowledgement
 * with weak word evidence may instead be a cough or other non-speech sound.
 * Do not apply this to a partial or sentence continuation: genuine short
 * answers, including "yes" and "是的", remain valid voice inputs.
 */
export function isLowEvidenceShortResponse(turn: VoiceTurn): boolean {
  if (!turn.final || !isShortAcknowledgement(turn.text)) return false;
  const words = turn.words ?? [];
  if (words.length === 0 || words.some((word) =>
    !Number.isFinite(word.confidence) || !Number.isFinite(word.start) ||
    !Number.isFinite(word.end) || word.end <= word.start
  )) return false;
  if (words.reduce((sum, word) => sum + word.end - word.start, 0) >= 600) return false;
  // Only this narrow, low-evidence case is dropped. Missing evidence falls back
  // to the existing behaviour instead of silently rejecting real short replies.
  return words.every((word) => word.confidence < 0.5);
}

export type TurnKind = "speech" | "filler" | "echo";

export type TurnAggregatorOptions = {
  /** Wait after the last finalized chunk, allowing the user to add information. */
  delayMs?: number;
  isEcho: (text: string) => boolean;
  onReady: (text: string) => void;
  onChange?: (text: string, waiting: boolean) => void;
  onIgnored?: (kind: "filler" | "echo", pending: string) => void;
};

/**
 * Commit only after a quiet window. A new substantive partial cancels the
 * countdown; a later final restarts it and is appended. Every `Turn` from the
 * same order replaces the previous one, while later orders are separate chunks.
 */
export class TurnAggregator {
  private readonly fragments = new Map<number, string>();
  private readonly finalized = new Set<number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly delayMs: number;
  private readonly options: TurnAggregatorOptions;

  constructor(options: TurnAggregatorOptions) {
    this.options = options;
    this.delayMs = options.delayMs ?? 1800;
  }

  get pendingText(): string {
    return joinTurnTexts([...this.fragments.values()]);
  }

  get pendingFinalText(): string {
    return joinTurnTexts(
      [...this.fragments.entries()]
        .filter(([order]) => this.finalized.has(order))
        .map(([, text]) => text),
    );
  }

  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private emit(waiting: boolean) {
    this.options.onChange?.(this.pendingText, waiting && Boolean(this.pendingFinalText));
  }

  private arm() {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      const text = this.pendingFinalText;
      if (!text) return;
      // Don't send real speech twice if a final arrives at the same time as the
      // countdown. The next final always starts a fresh aggregation window.
      this.clear();
      this.options.onReady(text);
    }, this.delayMs);
  }

  accept(turn: VoiceTurn): TurnKind {
    const text = turn.text.trim();
    if (!text) return "speech";
    if (this.options.isEcho(text)) {
      if (turn.final) this.finalized.add(turn.order);
      if (!this.pendingFinalText) this.clearTimer();
      this.options.onIgnored?.("echo", this.pendingText);
      return "echo";
    }
    if (isLoneFiller(text) || isLowEvidenceShortResponse(turn)) {
      // An ordinary “嗯” must not interrupt playback or send a message by itself.
      // If it occurs while collecting a real sentence, leave that timer running.
      if (turn.final) this.finalized.add(turn.order);
      this.options.onIgnored?.("filler", this.pendingText);
      return "filler";
    }
    if (this.finalized.has(turn.order)) {
      // Already committed finals are the most accurate version of that turn.
      // Duplicate WebSocket messages must not send it twice.
      if (turn.final) return "speech";
    }

    this.fragments.set(turn.order, text);
    if (turn.final) {
      this.finalized.add(turn.order);
      this.arm();
      this.emit(true);
    } else {
      // The user is still adding to this thought; don't send a preceding final
      // while this partial is arriving.
      this.clearTimer();
      this.emit(false);
    }
    return "speech";
  }

  /** Cancel any scheduled send and drop partial text (voice session is over). */
  clear() {
    this.clearTimer();
    this.fragments.clear();
    this.finalized.clear();
    this.emit(false);
  }
}
