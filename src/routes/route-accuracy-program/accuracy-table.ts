/** The table the CLI prints for one accuracy reading. PURE. */
import type { AccuracyReading, Bucket, NamedRow, QuestionReading } from "../route-accuracy.types.ts";
import { FLOOR, MECHANICAL_MAX_FILES, MECHANICAL_MAX_LINES, MIN_SAMPLE } from "./scoring.ts";

const PERCENT = 100;
const NAMED_ROWS = 40;

const pct = (share: number): string => `${Math.round(share * PERCENT)}%`;
const rowsText = (list: readonly NamedRow[]): string => {
  const shown = list.slice(0, NAMED_ROWS).map(({ row, asks }) => `row-${row}${asks > 1 ? ` (asked ${asks} times)` : ""}`).join(", ");
  return list.length > NAMED_ROWS ? `${shown}, and ${list.length - NAMED_ROWS} more` : shown;
};
const cell = (bucket: Bucket, at: "rate" | "nearRate"): string => bucket.n === 0 ? "-" : (bucket[at] === undefined ? `n=${bucket.n}, not a rate` : `${pct(bucket[at] as number)} of ${bucket.n}`);

/**
 * THE TABLE the CLI prints.
 * @param reading the whole accuracy reading to print
 */
export function formatRouteAccuracy(reading: AccuracyReading): string {
  if (reading.decisions === 0) return "no provider decisions in the log";
  const out: string[] = [
    `Routing provider accuracy: ${reading.decisions} decisions via jev on ${reading.rows} rows, each row once by its latest decision.`,
    `Measured ${reading.measured} rows; held out ${reading.heldOut.length}; no merged pull request ${reading.unjoined.length}. A rate needs at least ${MIN_SAMPLE} decisions.`,
    `Truth: score is the level of the nearest example in the criteria (files and changed lines); mechanical is at most ${MECHANICAL_MAX_FILES} files and ${MECHANICAL_MAX_LINES} changed lines. The answer scored is the one the provider gave.`,
  ];
  for (const questionReading of reading.questions) out.push(...questionRows(questionReading));
  out.push(...unmeasuredRows(reading));
  return out.join("\n");
}

/**
 * The rows of one scored question's section: the header, each confidence bucket, the two floor buckets, and the no-answer note.
 * @param reading the question's reading
 * @returns the rows to push
 */
function questionRows(reading: QuestionReading): string[] {
  const { question, buckets, underFloor, atOrOver, noAnswer } = reading;
  const isWithNear = question === "score";
  const nearCell = (bucket: Bucket) => isWithNear ? cell(bucket, "nearRate") : "";
  const rows = ["", question, `  ${"confidence".padEnd(16)}${"agrees with the diff".padEnd(26)}${isWithNear ? "within one level" : ""}`.trimEnd()];
  for (const bucket of buckets) rows.push(`  ${bucket.label.padEnd(16)}${cell(bucket, "rate").padEnd(26)}${nearCell(bucket)}`.trimEnd());
  rows.push(`  the floor, ${FLOOR}:`);
  for (const bucket of [underFloor, atOrOver]) rows.push(`    ${bucket.label.padEnd(14)}${cell(bucket, "rate").padEnd(26)}${nearCell(bucket)}`.trimEnd());
  if (noAnswer.length > 0) rows.push(`  no answer of the provider's to score on ${noAnswer.length} measured rows: ${rowsText(noAnswer.map((row) => ({ row, asks: 0 })))}`);
  return rows;
}

/**
 * The rows after the questions: the unmeasured questions, the held-out rows, the unjoined rows, the repeated rows, and the unreadable count.
 * @param reading the whole reading
 * @returns the rows to push
 */
function unmeasuredRows(reading: AccuracyReading): string[] {
  const rows: string[] = [];
  for (const { question, why } of reading.notMeasured) rows.push("", `${question}: NOT MEASURED (${why})`);
  if (reading.heldOut.length > 0) rows.push("", `Held out, named as an example in the criteria (${reading.heldOut.length}): ${rowsText(reading.heldOut)}`);
  if (reading.unjoined.length > 0) rows.push("", `No merged pull request found (${reading.unjoined.length}): ${rowsText(reading.unjoined)}`);
  if (reading.repeated.length > 0) rows.push("", `Asked more than once, counted once (${reading.repeated.length}): ${rowsText(reading.repeated)}`);
  if (reading.unreadable > 0) rows.push("", `${reading.unreadable} log line${reading.unreadable === 1 ? "" : "s"} could not be read and ${reading.unreadable === 1 ? "is" : "are"} not in this reading.`);
  return rows;
}
