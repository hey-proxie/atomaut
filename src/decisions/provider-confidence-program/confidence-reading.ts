/** THE READING: decision-log lines tallied into one row per use and question. PURE. */
import type { AnswerReading, ConfidenceReading, ConfidenceRow, DecisionLine, DecisionParsed, Parsed, ReadingOptions, Scan, Tally } from "../provider-confidence.types.ts";
import { MAX_WINDOW_MS } from "./window.ts";

/** What `settle` writes for an answer the floor held back: `under the floor 0.7`. The number is read off the line, because the floor is the host's and a question's own, not this module's. */
const FLOOR_IN_REASON = /under the floor (\d*\.?\d+)/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * `recordOutcome` appends `{ use, id, outcome, at }` after a decision: understood, and not a decision asked, so it is neither counted nor reported as unreadable.
 * @param line the parsed log line
 */
const isOutcome = (line: Record<string, unknown>): boolean =>
  typeof line.use === "string" && typeof line.outcome === "string" && isNumber(line.at) && line.answers === undefined;

/**
 * THE READING, over decision-log lines. A `string` is a raw log line; anything else is a line already parsed. The window is `[now - windowMs, now]` over each decision's `at`, so an older
 * line, and one from the future of `now`, is not counted. Rows come back ordered by use and then question.
 * An unreadable line is counted and named by its position, never dropped, since a reading that skipped lines silently would look complete and be wrong.
 * A provider that is optional writes no line, so an empty reading is normal and is said so, quietly.
 * @param lines the log's lines, raw text or already parsed
 * @param options the clock, the window and the host's declared floor
 * @param options.now the time the window ends at, in milliseconds
 * @param options.windowMs how far back the window reaches, in milliseconds
 * @param options.declaredFloor the host's declared floor, when it declares one
 */
export function confidenceReading(lines: readonly unknown[], { now, windowMs, declaredFloor }: ReadingOptions): ConfidenceReading {
  if (!(windowMs > 0 && windowMs <= MAX_WINDOW_MS)) throw new RangeError(`the window must be from 1 to ${MAX_WINDOW_MS} milliseconds, not ${String(windowMs)}`);
  const since = now - windowMs;
  const scan = scanWindow(lines, since, now);
  return { since, until: now, decisions: scan.decisions, rows: sortedRows(scan.tallies, declaredFloor), unreadable: { count: scan.unreadable.length, lines: scan.unreadable } };
}

function scanWindow(lines: readonly unknown[], since: number, until: number): Scan {
  const parsedLines = lines.map((raw, index) => ({ parsed: parseLine(raw), line: index + 1 }));
  const decisions = parsedLines.map(({ parsed }) => parsed).filter((parsed): parsed is DecisionParsed => isDecisionInWindow(parsed, { since, until }));
  const tallies = new Map<string, Tally>();
  for (const { decision } of decisions) tallyDecision(tallies, decision);
  const unreadable = parsedLines.filter(({ parsed }) => parsed.kind === "unreadable").map(({ line }) => line);
  return { since, until, decisions: decisions.length, tallies, unreadable };
}

function isDecisionInWindow(parsed: Parsed, { since, until }: Pick<Scan, "since" | "until">): parsed is DecisionParsed {
  return parsed.kind === "decision" && parsed.decision.at >= since && parsed.decision.at <= until;
}

function tallyDecision(tallies: Map<string, Tally>, decision: DecisionLine): void {
  for (const [question, answer] of decision.answers) {
    const key = JSON.stringify([decision.use, question]);
    tallies.set(key, withAnswer(tallies.get(key) ?? emptyTally(decision.use, question), answer, decision.at));
  }
}

function sortedRows(tallies: Map<string, Tally>, declaredFloor: number | undefined): ConfidenceRow[] {
  return tallies.values()
    .map((tally) => rowOf(tally, declaredFloor))
    .toArray()
    .toSorted((a, b) => a.use.localeCompare(b.use) || a.question.localeCompare(b.question));
}

/**
 * A blank line is the log's trailing newline, not a record, and the JSON text `null` is a line this module cannot read.
 * @param raw the log line, as text or already parsed
 */
function parseLine(raw: unknown): Parsed {
  if (typeof raw === "string" && raw.trim() === "") return { kind: "blank" };
  const value = typeof raw === "string" ? parseJson(raw) : raw;
  if (!isRecord(value)) return { kind: "unreadable" };
  if (isOutcome(value)) return { kind: "outcome" };
  const decision = readDecision(value);
  return decision === undefined ? { kind: "unreadable" } : { kind: "decision", decision };
}

/**
 * A line that is not JSON is the `unreadable` kind, which is how the caller hears of it: it is counted and named, not lost.
 * @param text the log line
 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readDecision(line: Record<string, unknown>): DecisionLine | undefined {
  if (typeof line.use !== "string" || line.use === "") return undefined;
  if (!isNumber(line.at) || !isRecord(line.answers)) return undefined;
  const answers = readAnswers(line.answers);
  return answers === undefined ? undefined : { use: line.use, at: line.at, answers };
}

function readAnswers(answerLines: Record<string, unknown>): Array<[string, AnswerReading]> | undefined {
  const answers = Object.entries(answerLines).map(([question, raw]): [string, AnswerReading | undefined] => [question, readAnswer(raw)]);
  return answers.every(([, answer]) => answer !== undefined) ? answers.map(([question, answer]) => [question, answer as AnswerReading]) : undefined;
}

/**
 * One answer of a decision line, or `undefined` when it is not the shape `decision-provider` writes (a `fellBack` boolean, a `confidence` that is a number when it is there at all).
 * `asked` is the provider's own answer, kept when the floor replaced it, so an answer with a confidence and an `asked` that fell back fell back for the floor, whatever words the reason uses.
 * An answer the floor held back is the provider saying it was unsure, and keeps its confidence.
 * @param raw the answer as the log holds it
 */
function readAnswer(raw: unknown): AnswerReading | undefined {
  if (!isRecord(raw) || typeof raw.fellBack !== "boolean") return undefined;
  if (raw.confidence !== undefined && !isNumber(raw.confidence)) return undefined;
  const confidence = raw.confidence;
  const underFloor = raw.fellBack && confidence !== undefined && raw.asked !== undefined;
  return { fellBack: raw.fellBack, confidence, underFloor, floor: underFloor ? floorIn(raw.reason) : undefined };
}

function floorIn(reason: unknown): number | undefined {
  const named = typeof reason === "string" ? FLOOR_IN_REASON.exec(reason)?.[1] : undefined;
  return named === undefined ? undefined : Number(named);
}

/** The tally of `use`'s `question`, which nobody has answered yet. PURE. */
function emptyTally(use: string, question: string): Tally {
  return { use, question, asked: 0, underFloor: 0, otherFallback: 0, confidences: [], floor: undefined };
}

/**
 * `tally` with one more `answer`, given at `at`, counted in. PURE.
 * A fall-back for any other reason is counted apart and never as low confidence, because a floor tuned against a 422 would be tuned against nothing.
 * The latest floor wins, since a floor that was moved is the one in force.
 */
function withAnswer(tally: Tally, answer: AnswerReading, at: number): Tally {
  const floor = answer.floor;
  const isFloorNewer = floor !== undefined && (tally.floor === undefined || at >= tally.floor.at);
  return {
    ...tally,
    asked: tally.asked + 1,
    confidences: answer.confidence === undefined ? tally.confidences : [...tally.confidences, answer.confidence],
    underFloor: answer.underFloor ? tally.underFloor + 1 : tally.underFloor,
    otherFallback: !answer.underFloor && answer.fellBack ? tally.otherFallback + 1 : tally.otherFallback,
    floor: isFloorNewer ? { value: floor, at } : tally.floor,
  };
}

function rowOf(tally: Tally, declaredFloor: number | undefined): ConfidenceRow {
  const floor = tally.floor === undefined ? (declaredFloor === undefined ? undefined : { value: declaredFloor, from: "declared" as const })
    : { value: tally.floor.value, from: "lines" as const };
  return {
    use: tally.use, question: tally.question, asked: tally.asked, underFloor: tally.underFloor, otherFallback: tally.otherFallback,
    answered: tally.confidences.length, underFloorShare: tally.underFloor / tally.asked,
    meanConfidence: mean(tally.confidences), medianConfidence: median(tally.confidences), floor,
  };
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

function mean(values: readonly number[]): number | undefined {
  return values.length === 0 ? undefined : values.reduce((sum, value) => sum + value, 0) / values.length;
}
