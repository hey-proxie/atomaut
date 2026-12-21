import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { format } from "node:util";

/** A stage that is a child process, which runs while the stages after it in the list do. */
export interface ChildStage { kind: "child"; name: string; command: string; args: readonly string[]; cwd: string; env?: NodeJS.ProcessEnv }

/**
 * A stage that runs in this process and blocks it until it ends. `run` is handed the file descriptor its child processes write their output to, and answers an exit status. What it prints through
 * `console` while it runs goes to the same file.
 */
export interface InlineStage { kind: "inline"; name: string; run: (out: number) => number }

export type Stage = ChildStage | InlineStage;

/** How one stage ended: its exit status and how many milliseconds it took. */
export interface StageResult { name: string; status: number; ms: number }

/** How a whole run ended: each stage's result in the order the stages were given, and the run's wall time in milliseconds. */
export interface StagedRun { stages: StageResult[]; wallMs: number }

/**
 * The names of the stages of `run` that failed, in the order the stages were given.
 * @param run how the stages ended
 * @returns the failed stages' names
 */
export const failedStages = (run: StagedRun): string[] => run.stages.filter((stage) => stage.status !== 0).map((stage) => stage.name);

const isChild = (stage: Stage): stage is ChildStage => stage.kind === "child";
const isInline = (stage: Stage): stage is InlineStage => stage.kind === "inline";

/**
 * The program a child stage runs under: it starts the stage's command, and writes how long that took to file descriptor 3. The run cannot read the time off the child's exit, because its event loop
 * is blocked by an inline stage while the child ends.
 */
const TIMER_PROGRAM = [
  'const { spawn } = require("node:child_process"); const { writeSync } = require("node:fs");',
  "const started = process.hrtime.bigint();",
  'const child = spawn(process.argv[1], process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit"] });',
  'child.on("error", (cause) => { console.error(cause.message); process.exit(127); });',
  'child.on("close", (code, signal) => { writeSync(3, String(Number(process.hrtime.bigint() - started) / 1e6)); process.exit(code ?? (signal === null ? 1 : 128)); });',
].join(" ");

/**
 * Run `stages` side by side, every one whatever another does, print each one's output under `== <name> == (<seconds> s)` once all have ended, and answer how each ended.
 *
 * Lint, typecheck and the tests depend on nothing that another produces, so the child stages start first and the inline ones run while they do. Each stage writes to a file of its own, never a pipe:
 * an inline stage blocks this process's event loop, and a piped child that wrote more than the pipe holds would block with it. The output is printed in the order of `stages`, so what a reader sees does
 * not depend on which stage ended first.
 * @param stages the stages, in the order their output is printed
 * @returns how each stage ended, and the run's wall time
 */
export async function runStages(stages: readonly Stage[]): Promise<StagedRun> {
  const scratch = mkdtempSync(join(tmpdir(), "check-changed-"));
  try {
    return await runIn(scratch, stages);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Run `stages` with their output files in the directory `scratch`.
 * @param scratch the directory for the stages' output
 * @param stages the stages to run
 * @returns how each stage ended
 */
async function runIn(scratch: string, stages: readonly Stage[]): Promise<StagedRun> {
  const started = performance.now();
  const outputOf = (stage: Stage): string => join(scratch, `${stage.name}.out`);
  const children = stages.filter(isChild).map((stage) => startChild(stage, outputOf(stage), scratch));
  const inline = stages.filter(isInline).map((stage) => runInline(stage, outputOf(stage)));
  const finished = [...inline, ...(await Promise.all(children))];
  const results = stages.map((stage) => finished.find((result) => result.name === stage.name) ?? { name: stage.name, status: 1, ms: 0 });
  results.forEach((result, at) => printStage(result, outputOf(stages[at])));
  return { stages: results, wallMs: performance.now() - started };
}

/**
 * Start `stage` writing to `output`.
 * @param stage the child stage
 * @param output the file its output goes to
 * @param scratch the directory for the file that holds its time
 * @returns how it ended
 */
function startChild(stage: ChildStage, output: string, scratch: string): Promise<StageResult> {
  const timeFile = join(scratch, `${stage.name}.time`);
  const [out, time] = [openSync(output, "w"), openSync(timeFile, "w")];
  const started = performance.now();
  const child = spawn(process.execPath, ["-e", TIMER_PROGRAM, stage.command, ...stage.args], { cwd: stage.cwd, env: stage.env ?? process.env, stdio: ["ignore", out, out, time] });
  closeSync(out);
  closeSync(time);
  return new Promise((resolve) => settleChild(child, (status) => resolve({ name: stage.name, status, ms: timeOf(timeFile) ?? performance.now() - started })));
}

/**
 * Call `done` once with how `child` ended: its exit status, 1 when it was killed, or 1 when it could not start.
 * @param child the child process
 * @param done what to call with the status
 */
function settleChild(child: ChildProcess, done: (status: number) => void): void {
  let settled = false;
  const settle = (status: number): void => {
    if (!settled) done(status);
    settled = true;
  };
  child.on("error", () => settle(1));
  child.on("close", (code) => settle(code ?? 1));
}

/**
 * The milliseconds the timer program wrote to `file`.
 * @param file the file descriptor 3 of the timer program wrote to
 * @returns the milliseconds, or null when it wrote none
 */
function timeOf(file: string): number | null {
  const ms = Number.parseFloat(readFileSync(file, "utf8"));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Run `stage` here, its output going to `output`.
 * @param stage the inline stage
 * @param output the file its output goes to
 * @returns how it ended
 */
function runInline(stage: InlineStage, output: string): StageResult {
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
  } catch (cause) {
    writeSync(out, `${(cause as Error).stack ?? String(cause)}\n`);
    return 1;
  }
}

/**
 * Run `run` with what it prints through `console` going to the file `out`.
 * @param out the file descriptor to write to
 * @param run what to run
 * @returns what `run` answers
 */
function withConsoleTo<T>(out: number, run: () => T): T {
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
function redirectConsole(out: number): () => void {
  const kept = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const toFile = (...args: unknown[]): void => void writeSync(out, `${format(...args)}\n`);
  Object.assign(console, { log: toFile, info: toFile, warn: toFile, error: toFile });
  return () => void Object.assign(console, kept);
}

/**
 * Print the heading of the stage that ended as `result`, and then what it wrote to `output`.
 * @param result how the stage ended
 * @param output the file its output is in
 */
function printStage(result: StageResult, output: string): void {
  console.log(`\n== ${result.name} == (${seconds(result.ms, 1)} s)`);
  process.stdout.write(readFileSync(output));
}

const seconds = (ms: number, digits: number): string => (ms / 1000).toFixed(digits);

/**
 * The last line of a run: whether it passed, how long it took, and how long each stage did.
 * @param run how the stages ended
 * @returns the line
 */
export function describeRun(run: StagedRun): string {
  const failed = failedStages(run);
  const times = run.stages.map((stage) => `${stage.name} ${seconds(stage.ms, 0)} s`).join(", ");
  const how = failed.length === 0 ? "passed" : `FAILED: ${failed.join(", ")}`;
  return `check:changed: ${how} in ${seconds(run.wallMs, 0)} s (${times})`;
}

/** The file in the suite-slot directory that gets one line for each `check:changed` run. */
export const CHECK_LOG = "check-changed.log";

/** What one run leaves in {@link CHECK_LOG}: when it started, the label that names its ticket, how its stages ended, the test files it ran, and whether the selection fell back to the whole suite. */
export interface RunRecord { at: number; label: string; run: StagedRun; testFiles: number; mode: "fallback" | "selected" }

const RECORDED_STAGES = ["lint", "typecheck", "tests"] as const;

/**
 * Append the line for `record` to {@link CHECK_LOG} in `dir`: its time, label, wall milliseconds, the milliseconds of lint, typecheck and tests, the test files that ran, `fallback` or `selected`, and
 * `passed` or `failed`, separated by tabs. A `dir` that does not exist is a machine with no suite slots, and nothing is written. A line that cannot be written is said on `write`, and the run goes on.
 * @param dir the suite-slot directory
 * @param record the run
 * @param write where to say a line could not be written
 */
export function recordRun(dir: string, record: RunRecord, write: (text: string) => void = (text) => process.stderr.write(text)): void {
  if (existsSync(dir)) appendLine(join(dir, CHECK_LOG), recordLine(record), write);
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
function appendLine(file: string, line: string, write: (text: string) => void): void {
  try {
    appendFileSync(file, line);
  } catch (cause) {
    write(`check:changed: could not record this run in ${file}: ${(cause as Error).message}\n`);
  }
}
