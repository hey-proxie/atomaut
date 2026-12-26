/**
 * module: the listener's question to the turn model (`turn-model.ts`), asked once for each pause: whether what was heard so far is a finished turn
 *
 * Asked after {@link TURN_CHECK_MS} of pause, with {@link KEPT_SILENCE_MS} of that pause left on the end, as Smart Turn's reference asks it. A finished turn
 * ends at once; an unfinished one is left to the full pause, and the transcript's guess is not asked about it. A model that gives no answer leaves the pause
 * rules to decide.
 */
import type { Answer, FinishedTurn, OnFinished, ReadingMark, Sofar, Verdict } from "./turn-ask.types.ts";

/** The pause after which the model is asked. */
export const TURN_CHECK_MS = 250;
/** How much of the pause the model hears on the end of the utterance. */
export const KEPT_SILENCE_MS = 200;
const SAMPLES_PER_MS = 16;

export class TurnAsk {
  readonly #finished: FinishedTurn;
  #asking = false;
  #asked: object | null = null;
  #verdict: Verdict = "pending";

  constructor(finished: FinishedTurn) {
    this.#finished = finished;
  }

  /** Asks the model about `sofar` once its pause is long enough, once a reading; `onFinished` is given the reading's mark when the model says it is finished. */
  ask(sofar: Sofar, onFinished: OnFinished): void {
    if (this.#asking || isSameReading(this.#asked, sofar.mark) || sofar.silentMs < TURN_CHECK_MS) return;
    this.#asking = true;
    this.#asked = sofar.mark;
    this.#verdict = "pending";
    void this.#settle(sofar, onFinished);
  }

  /** Waits for the model's answer about `sofar`, then records it and calls `onFinished` when it is finished; a failed answer is no answer. */
  async #settle(sofar: Sofar, onFinished: OnFinished): Promise<void> {
    try {
      const verdict = await this.#verdictOf(sofar);
      this.#answered(sofar.mark, { verdict, onFinished });
    } finally {
      this.#asking = false;
    }
  }

  /** The model's answer about `sofar`, or "failed" when it fails to give one. */
  async #verdictOf(sofar: Sofar): Promise<Verdict> {
    try {
      return (await this.#finished(lastHeard(sofar))) ?? "failed";
    } catch {
      return "failed";
    }
  }

  /** Whether the model is deciding the reading `mark`: it was asked about it and has not answered "no answer". */
  decides(mark: object): boolean {
    return isSameReading(this.#asked, mark) && this.#verdict !== "failed";
  }

  #answered(mark: object, { verdict, onFinished }: Answer): void {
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
  const earlier = checked as ReadingMark | null;
  const now = mark as ReadingMark;
  return earlier !== null && earlier.heard === now.heard && earlier.voicedMs === now.voicedMs;
}
