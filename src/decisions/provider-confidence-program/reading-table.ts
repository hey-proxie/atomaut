/** The plain table a person reads of a confidence reading. PURE. */
import type { ConfidenceReading, ConfidenceRow } from "../provider-confidence.types.ts";

/** The line numbers a formatted reading names before it says how many more there were. */
const NAMED_LINES = 10;
const PERCENT = 100;
const EMPTY_READING = "no provider decisions in the window";

const percent = (share: number): string => `${Math.round(share * PERCENT)}%`;
const confidenceText = (value: number | undefined): string => (value === undefined ? "-" : value.toFixed(2));
const floorText = (floor: ConfidenceRow["floor"]): string =>
  floor === undefined ? "not known" : `${floor.value}${floor.from === "declared" ? " (declared)" : ""}`;

/**
 * The plain table a person reads: one row per question, the floor beside it. An empty reading says `no provider decisions in the window` and still names any unreadable line.
 * @param reading the reading to print
 */
export function formatConfidenceReading(reading: ConfidenceReading): string {
  const span = `${new Date(reading.since).toISOString()} to ${new Date(reading.until).toISOString()}`;
  const head = [`Provider confidence, ${span}`, ""];
  if (reading.rows.length === 0) return [...head, EMPTY_READING, ...unreadableText(reading.unreadable)].join("\n");
  return [
    ...head, ...readingTableLines(reading.rows), "",
    `${reading.decisions} decision${reading.decisions === 1 ? "" : "s"} asked in the window.`,
    "under floor: the provider answered and the floor held it back. other fallback: a refusal, a 422, a timeout or an unreadable answer, never counted as low confidence.",
    "mean and median are over the answers that carried a confidence, an under-floor one included.",
    ...unreadableText(reading.unreadable),
  ].join("\n");
}

function readingTableLines(rows: readonly ConfidenceRow[]): string[] {
  const cells = rows.map((row) => [
    row.use, row.question, String(row.asked), String(row.underFloor), percent(row.underFloorShare), String(row.otherFallback),
    String(row.answered), confidenceText(row.meanConfidence), confidenceText(row.medianConfidence), floorText(row.floor),
  ]);
  const header = ["use", "question", "asked", "under floor", "share", "other fallback", "answered", "mean", "median", "floor"];
  return table([header, ...cells]);
}

function table(rows: readonly string[][]): string[] {
  const widths = rows[0]?.map((_, column) => Math.max(...rows.map((row) => (row[column] ?? "").length))) ?? [];
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd());
}

function unreadableText({ count, lines }: ConfidenceReading["unreadable"]): string[] {
  if (count === 0) return [];
  const named = lines.slice(0, NAMED_LINES).join(", ");
  const more = count > NAMED_LINES ? ` and ${count - NAMED_LINES} more` : "";
  return [`${count} log line${count === 1 ? "" : "s"} could not be read and ${count === 1 ? "is" : "are"} not in this reading: line ${named}${more}.`];
}
