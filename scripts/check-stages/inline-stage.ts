/**
 * A stage that runs in this process, with what it prints going to its output file.
 */

import { closeSync, openSync, writeFileSync, writeSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { format } from "node:util";

import type { InlineStage, Stage, StageResult } from "../check-changed/check-stages.types.ts";
import type { RestoreConsole,Work } from "./inline-stage.types.ts";

/**
 * The result of `stage`, which is not run, saying so in `output`.
 * @param stage the inline stage
 * @param output the file its output goes to
 * @returns a failed result
 */
export function skipInline(stage: Stage, output: string): StageResult {
  writeFileSync(output, "not run: this run was told to end (SIGTERM)\n");
  return { name: stage.name, status: 1, ms: 0 };
}

/**
 * Run `stage` here, its output going to `output`.
 * @param stage the inline stage
 * @param output the file its output goes to
 * @returns how it ended
 */
export function runInline(stage: InlineStage, output: string): StageResult {
  const out = openSync(output, "w");
  const started = performance.now();
  try {
    return { name: stage.name, status: inlineStatus(stage, out), ms: performance.now() - started };
  } finally {
    closeSync(out);
  }
}

/**
 * The exit status of `stage`, which has failed, and says why in its output, when it throws.
 * @param stage the inline stage
 * @param out the file descriptor of its output
 * @returns the exit status
 */
function inlineStatus(stage: InlineStage, out: number): number {
  try {
    return withConsoleTo(out, () => stage.run(out));
  } catch (error) {
    writeSync(out, `${(error as Error).stack ?? String(error)}\n`);
    return 1;
  }
}

/**
 * Run `run` with what it prints through `console` going to the file `out`.
 * @param out the file descriptor to write to
 * @param run what to run
 * @returns what `run` answers
 */
function withConsoleTo<T>(out: number, run: Work<T>): T {
  const restore = redirectConsole(out);
  try {
    return run();
  } finally {
    restore();
  }
}

/**
 * Send what `console` prints to the file `out`.
 * @param out the file descriptor to write to
 * @returns the function that puts `console` back
 */
function redirectConsole(out: number): RestoreConsole {
  const kept = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const toFile = (...arguments_: unknown[]): void => void writeSync(out, `${format(...arguments_)}\n`);
  Object.assign(console, { log: toFile, info: toFile, warn: toFile, error: toFile });
  return () => void Object.assign(console, kept);
}
