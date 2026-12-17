/**
 * module: the listener's question to the turn model (`turn-model.ts`), asked once for each pause: whether what was heard so far is a finished turn
 *
 * Asked after {@link TURN_CHECK_MS} of pause, with {@link KEPT_SILENCE_MS} of that pause left on the end, as Smart Turn's reference asks it. A finished turn
 * ends at once; an unfinished one is left to the full pause, and the transcript's guess is not asked about it. A model that gives no answer leaves the pause
 * rules to decide.
 */
import type { Segment } from "./utterance.ts";

/** The pause after which the model is asked. */
export const TURN_CHECK_MS = 250;
/** How much of the pause the model hears on the end of the utterance. */
export const KEPT_SILENCE_MS = 200;
const SAMPLES_PER_MS = 16;

/** The model's answer for `samples`: true for a finished turn, false for an unfinished one, null for none. */
export type FinishedTurn = (samples: Int16Array) => Promise<boolean | null>;
/** What the listener is hearing: its segment so far, the pause at its end, and the mark of this reading. */
type Sofar = Readonly<{ segment: Segment; silentMs: number; mark: object }>;

export class TurnAsk {
  readonly #finished: FinishedTurn;
  #asking = false;
  #asked: object | null = null;
  #verdict: boolean | null | undefined;

  constructor(finished: FinishedTurn) {
    this.#finished = finished;
  }

  /** Asks the model about `sofar` once its pause is long enough, once a reading; `onFinished` is given the reading's mark when the model says it is finished. */
  ask(sofar: Sofar, onFinished: (mark: object) => void): void {
    if (this.#asking || isSameReading(this.#asked, sofar.mark) || sofar.silentMs < TURN_CHECK_MS) return;
    [this.#asking, this.#asked, this.#verdict] = [true, sofar.mark, undefined];
    void this.#finished(lastHeard(sofar)).catch(() => null)
      .then((verdict) => this.#answered(sofar.mark, { verdict, onFinished }))
      .finally(() => { this.#asking = false; });
  }

  /** Whether the model is deciding the reading `mark`: it was asked about it and has not answered "no answer". */
  decides(mark: object): boolean {
    return isSameReading(this.#asked, mark) && this.#verdict !== null;
  }

  #answered(mark: object, { verdict, onFinished }: Readonly<{ verdict: boolean | null; onFinished: (mark: object) => void }>): void {
    if (!isSameReading(this.#asked, mark)) return;
    this.#verdict = verdict;
    if (verdict === true) onFinished(mark);
  }
}

/** The samples of the `segment` heard so far, with only {@link KEPT_SILENCE_MS} of the `silentMs` of pause at its end left on. */
export function lastHeard({ segment, silentMs }: Pick<Sofar, "segment" | "silentMs">): Int16Array {
  const cut = Math.max(0, Math.round((silentMs - KEPT_SILENCE_MS) * SAMPLES_PER_MS));
  return segment.samples.subarray(0, Math.max(0, segment.samples.length - cut));
}

/** Whether `mark` is the reading `checked` was: the same utterance, with nothing said into it since. */
export function isSameReading(checked: object | null, mark: object): boolean {
  const [earlier, now] = [checked as { heard?: unknown; voicedMs?: number } | null, mark as { heard?: unknown; voicedMs?: number }];
  return earlier !== null && earlier.heard === now.heard && earlier.voicedMs === now.voicedMs;
}
