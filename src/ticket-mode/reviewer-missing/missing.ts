// @ts-check
/** A reviewer that is on in settings and not in the pool (HEY-66): the record the pool keeps of it, and the sentence the log, the signal, the page and doctor all say. */
import type { GateRead, Said } from "./missing.types.ts";

/** How often the line is repeated and the gate looked at again. */
export const REPEAT_MS = 60 * 60_000;

const LEAD = "reviewer on, but none loaded: ";

/** A reviewer found missing as the pool is made, and what has been looked at and said of it since. */
export class MissingReviewer {
  /** Why the reviewer's gate refuses, or null when the plugin's activation gave no reviewer. */
  #refusal: string | null;
  #isGateLoading = false;
  #lookedAt: number | null = null;
  #said: Said | null = null;

  constructor(refusal: string | null) {
    this.#refusal = refusal;
  }

  /** Whether the activation gave no reviewer, rather than the gate refusing one. */
  get isNoneLoaded(): boolean {
    return this.#refusal === null;
  }

  /** The one sentence that says why and the step that mends it. */
  get sentence(): string {
    if (this.#refusal === null) return `${LEAD}restart the board`;
    return this.#isGateLoading ? `${LEAD}its gate loads now, so restart the board` : `${LEAD}${this.#refusal.replace(/\.$/, "")}. Fix that, then restart the board`;
  }

  /** Whether the gate refused and has not been looked at in the last {@link REPEAT_MS} before `now`; true takes that look. */
  takeLook(now: number): boolean {
    if (this.#refusal === null || isWithinRepeat(this.#lookedAt, now)) return false;
    this.#lookedAt = now;
    return true;
  }

  /** Records `read`, the gate as a look found it: loading, or why it refuses now. */
  found(read: GateRead): void {
    this.#isGateLoading = read.refusal === null;
    this.#refusal = read.refusal ?? this.#refusal;
  }

  /** Whether the sentence is to be logged at `now`, being new or last said {@link REPEAT_MS} ago; true records it as said. */
  takeSaying(now: number): boolean {
    const { sentence } = this;
    if (this.#said?.sentence === sentence && isWithinRepeat(this.#said.at, now)) return false;
    this.#said = { sentence, at: now };
    return true;
  }
}

/** Whether `at` is a time less than {@link REPEAT_MS} before `now`. PURE. */
const isWithinRepeat = (at: number | null, now: number): boolean => at !== null && now - at < REPEAT_MS;
