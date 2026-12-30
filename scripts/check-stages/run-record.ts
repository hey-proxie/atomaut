/**
 * The line each run leaves in the suite-slot directory's log.
 */

import { appendFileSync,existsSync } from "node:fs";
import { join } from "node:path";

import { failedStages } from "./outcome.ts";
import type { LineWriter,RunRecord } from "./run-record.types.ts";

/** The file in the suite-slot directory that gets one line for each `check:changed` run. */
export const CHECK_LOG = "check-changed.log";

const RECORDED_STAGES = ["lint", "typecheck", "tests"] as const;

/**
 * Append the line for `record` to {@link CHECK_LOG} in `directory`: its time, label, wall milliseconds, the milliseconds of lint, typecheck and tests, the test files that ran, `fallback` or `selected`, and
 * `passed` or `failed`, separated by tabs. A `directory` that does not exist is a machine with no suite slots, and nothing is written. A line that cannot be written is said on `write`, and the run goes on.
 * @param directory the suite-slot directory
 * @param record the run
 * @param write where to say a line could not be written
 */
export function recordRun(directory: string, record: RunRecord, write: LineWriter = (text) => process.stderr.write(text)): void {
  if (existsSync(directory)) appendLine(join(directory, CHECK_LOG), recordLine(record), write);
}

/**
 * The tab-separated line for `record`.
 * @param record the run
 * @returns the line, with its newline
 */
function recordLine(record: RunRecord): string {
  const stageMs = RECORDED_STAGES.map((name) => Math.round(record.run.stages.find((stage) => stage.name === name)?.ms ?? 0));
  const outcome = failedStages(record.run).length === 0 ? "passed" : "failed";
  return `${[new Date(record.at).toISOString(), record.label, Math.round(record.run.wallMs), ...stageMs, record.testFiles, record.mode, outcome].join("\t")}\n`;
}

/**
 * Append `line` to `file`, or say on `write` why it could not be.
 * @param file the log
 * @param line the line to add
 * @param write where to say it could not be added
 */
function appendLine(file: string, line: string, write: LineWriter): void {
  try {
    appendFileSync(file, line);
  } catch (error) {
    write(`check:changed: could not record this run in ${file}: ${(error as Error).message}\n`);
  }
}
