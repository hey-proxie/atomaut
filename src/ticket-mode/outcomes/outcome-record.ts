// @ts-check

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { OutcomeRecord, OutcomeRun, OutcomeSubject, SkippedMark } from "./index.types.ts";
import { addModelTokens } from "./round-tokens.ts";
/** Kept for the run-eval test, which imports the record type from here. */
export type { OutcomeRecord } from "./index.types.ts";

/**
 * The outcome log in `stateDirectory`.
 * @param stateDirectory the state folder of the board
 */
export const outcomesPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "outcomes.jsonl");

/**
 * The record of a run with `rounds`, as it stands after its latest round. PURE.
 * @param subject what the run is known by apart from its rounds
 * @param run the run, with its rounds so far
 */
export function outcomeRecordOf(subject: OutcomeSubject, run: OutcomeRun): OutcomeRecord {
  const last = run.rounds.at(-1);
  if (last === undefined) throw new Error(`${subject.ticket}'s run has no round to record`);
  const reviews = run.reviews ?? [];
  const reviewed = reviews.length === 0 ? {} : { reviews, reviewerTokens: addModelTokens(reviews.flatMap(({ tokens }) => (tokens === undefined ? [] : [tokens]))) };
  return {
    ...boundOf([...run.rounds, ...reviews]), v: 1, run: `${subject.ticket}@${run.since}`, ...subject, ...(run.batch !== undefined && { batch: run.batch }), at: last.endedAt, rounds: run.rounds, ...reviewed, final: last.outcome,
    needsYou: run.rounds.filter(({ outcome }) => outcome === "needs-human").length,
    wallMs: run.rounds.reduce((sum, { startedAt, endedAt }) => sum + (startedAt === null ? 0 : Math.max(0, endedAt - startedAt)), 0),
    tokens: addModelTokens(run.rounds.flatMap(({ tokens }) => (tokens === undefined ? [] : [tokens]))),
  };
}

/** `lowerBound` when any of the rounds or reviews of `spends` is one, else nothing. PURE. */
const boundOf = (spends: readonly SkippedMark[]): Pick<SkippedMark, "lowerBound"> => (spends.some(({ lowerBound }) => lowerBound === true) ? { lowerBound: true } : {});

/**
 * Append `record` to the log at `path`, making its folder. Throws when it cannot be written. Each round's end appends the run's whole record again, so the log never waits for a run to be over: the latest line of a run is its record.
 * @param path the outcome log's path
 * @param record the record to append
 */
export function appendOutcome(path: string, record: OutcomeRecord): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(record)}\n`);
}

const isRecord = (value: unknown): value is OutcomeRecord => {
  const record = value as Partial<Record<keyof OutcomeRecord, unknown>> | null;
  return typeof record === "object" && record !== null && record.v === 1 && typeof record.run === "string" && typeof record.ticket === "string" && typeof record.at === "number"
    && Array.isArray(record.rounds) && typeof record.tokens === "object" && record.tokens !== null;
};

/**
 * Every line of the log at `path`, in order. None when there is no log yet. Throws, naming the line, when a line is not a record: an unreadable log is an error, not empty.
 * @param path the outcome log's path
 */
export function readOutcomes(path: string): OutcomeRecord[] {
  if (!existsSync(path)) return [];
  const records: OutcomeRecord[] = [];
  for (const [index, line] of readFileSync(path, "utf8").split("\n").entries()) {
    if (line.trim() !== "") records.push(recordOfLine(line, index + 1, path));
  }
  return records;
}

function recordOfLine(line: string, lineNumber: number, path: string): OutcomeRecord {
  const value = parseOutcomeLine(line, lineNumber, path);
  if (!isRecord(value)) throw new Error(`line ${lineNumber} of the outcome log ${path} is not an outcome record`);
  return value;
}

function parseOutcomeLine(line: string, lineNumber: number, path: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`line ${lineNumber} of the outcome log ${path} is not JSON`);
  }
}

/**
 * The record of each run: its latest line, in the order the runs first appear. PURE.
 * @param records the log's records, in order
 */
export function latestOutcomes(records: readonly OutcomeRecord[]): OutcomeRecord[] {
  return new Map(records.map((record) => [record.run, record])).values().toArray();
}
