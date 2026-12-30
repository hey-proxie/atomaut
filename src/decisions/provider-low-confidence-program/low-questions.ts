/** THE BAR: which questions the provider is often unsure of, and whether one has come up. PURE. */
import type { ConfidenceReading, ConfidenceRow } from "../provider-confidence.types.ts";
import type { LowConfidenceOptions, VerdictOfQuestion } from "../provider-low-confidence.types.ts";

/** The least decisions a question must have been asked in the window before its share means anything. */
export const MIN_DECISIONS = 20;
/** The share of those held back by the floor that a question must EXCEED. */
export const MIN_UNDER_FLOOR_SHARE = 0.3;

/**
 * `<use>/<question>`: the one name a question has across the reading, the row's title and the check command.
 *
 * @param row the question's row, whose use and question make its key
 */
export const questionKey = (row: Pick<ConfidenceRow, "use" | "question">): string => `${row.use}/${row.question}`;

/**
 * THE QUESTIONS WORTH A ROW: asked at least `minDecisions` times and held back by the floor on MORE than `share` of them. Pure, over the reading `confidenceReading` returns. An answer that fell back
 * for any other reason (a refusal, a 422) is not under the floor, so it is not counted here (`provider-confidence.ts` counts it apart).
 *
 * @param reading the reading `confidenceReading` returns
 * @param options the thresholds, defaulting to `MIN_DECISIONS` and `MIN_UNDER_FLOOR_SHARE`
 * @param options.minDecisions the fewest decisions a question must have been asked
 * @param options.share the share held back by the floor that a question must exceed
 */
export function lowConfidenceQuestions(reading: ConfidenceReading, { minDecisions = MIN_DECISIONS, share = MIN_UNDER_FLOOR_SHARE }: LowConfidenceOptions = {}): ConfidenceRow[] {
  return reading.rows.filter((row) => row.asked >= minDecisions && row.underFloorShare > share);
}

/**
 * Whether one question has come up: `settled` needs at least `minDecisions` AND a share at or under `share`. Too few decisions is a different answer from a good one, and never `settled`.
 *
 * @param reading the decision log's reading for the window
 * @param key the question's key, `<use>/<question>`
 * @param options the thresholds, defaulting to the constants
 */
export function questionVerdict(reading: ConfidenceReading, key: string, options: LowConfidenceOptions = {}): VerdictOfQuestion {
  const { minDecisions = MIN_DECISIONS, share = MIN_UNDER_FLOOR_SHARE } = options;
  const row = reading.rows.find((candidate) => questionKey(candidate) === key);
  if (row === undefined) return { verdict: "not-asked" };
  if (row.asked < minDecisions) return { verdict: "too-few", row };
  return { verdict: row.underFloorShare > share ? "still-low" : "settled", row };
}
