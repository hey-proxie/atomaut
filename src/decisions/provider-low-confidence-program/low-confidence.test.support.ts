/** The decisions and the windows the low-confidence tests read. */
import type { ConfidenceReading } from "../provider-confidence.types.ts";
import { confidenceReading } from "../provider-confidence-program/confidence-reading.ts";
import type { DecisionCounts, Line, LineInput } from "../provider-low-confidence.types.ts";
import { lowConfidenceQuestions } from "./low-questions.ts";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const NOW = Date.parse("2026-10-10T08:00:00Z");
export const REPO = "a11ign/a11ign";

const given: Line = { value: "no", confidence: 0.9, fellBack: false };
const under = (confidence = 0.5): Line => ({ value: "no", confidence, fellBack: true, asked: "yes", reason: `yes at ${confidence}, under the floor 0.7` });
const refused: Line = { value: "no", fellBack: true, reason: "the API answered HTTP 422" };
const line = ({ use, question, answer, at = NOW - HOUR }: LineInput): Line =>
  ({ use, id: "row-1", fields: ["title"], questions: [question], answers: { [question]: answer }, via: "jev", fellBack: answer.fellBack, at });
/**
 * `total` decisions of one question, `held` of them held back by the floor and `refusals` of them refused; the rest are answered at the floor or over it.
 * @param use the use the decisions belong to
 * @param question the question they answered
 * @param counts how many decisions, and how many of each kind
 * @param counts.total the decisions made
 * @param counts.held the decisions held back by the floor
 * @param counts.refusals the decisions that were refused
 */
export function decisions(use: string, question: string, { total, held, refusals = 0 }: DecisionCounts): Line[] {
  return Array.from({ length: total }, (_, i) => line({ use, question, answer: i < held ? under() : (i < held + refusals ? refused : given) }));
}
export const readingOf = (lines: Line[], windowMs = DAY): ConfidenceReading => confidenceReading(lines, { now: NOW, windowMs });
export const keysOf = (reading: ConfidenceReading): string[] => lowConfidenceQuestions(reading).map((row) => `${row.use}/${row.question}`);

export const LOW = decisions("model-routing", "score", { total: 24, held: 10 });
export const TWO_LOW = [...LOW, ...decisions("model-routing", "subsystems", { total: 22, held: 15 })];
