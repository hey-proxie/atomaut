// check:changed's stages, run side by side, and the record of how long each took (HEY-232)
//
// LINT, TYPECHECK AND THE TESTS DEPEND ON NOTHING THAT ANOTHER ONE PRODUCES, so a run starts lint and typecheck as child processes and runs the tests while they run, in the slot the run already holds.
// Each stage writes to a file of its own, never a pipe: the tests stage blocks this process's event loop (`spawnSync`), and a piped child that wrote more than the pipe holds would block with it.
// The output is printed after every stage has ended, in the order the stages were given, under a heading that carries the stage's wall time, so what a worker reads does not depend on which stage ended first.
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

/** The names of the stages that failed, in the order the stages were given. */
export const failedStages = (run: StagedRun): string[] => run.stages.filter((stage) => stage.status !== 0).map((stage) => stage.name);

/**
 * The program a child stage runs under: it starts the stage's command, and writes how long that took to file descriptor 3. This process cannot read the time off the child's exit, because its event
 * loop is blocked by an inline stage while the child ends.
 */
const TIMER_PROGRAM = [
  'const { spawn } = require("node:child_process"); const { writeSync } = require("node:fs");',
  "const started = process.hrtime.bigint();",
  'const child = spawn(process.argv[1], process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit"] });',
  'child.on("error", (cause) => { console.error(cause.message); process.exit(127); });',
  'child.on("close", (code, signal) => { writeSync(3, String(Number(process.hrtime.bigint() - started) / 1e6)); process.exit(code ?? (signal === null ? 1 : 128)); });',
].join(" ");

/** Start every child stage, run the inline ones, wait for the rest, print each stage's output under its heading, and answer how each ended. Every stage runs, whatever another one does. */
export async function runStages(stages: readonly Stage[]): Promise<StagedRun> {
  const scratch = mkdtempSync(join(tmpdir(), "check-changed-"));
  const outputOf = (stage: Stage): string => join(scratch, `${stage.name}.out`);
  const started = performance.now();
  try {
    const pending = new Map<Stage, Promise<StageResult>>();
    for (const stage of stages) if (stage.kind === "child") pending.set(stage, startChild(stage, outputOf(stage), scratch));
    const results = new Map<Stage, StageResult>();
    for (const stage of stages) if (stage.kind === "inline") results.set(stage, runInline(stage, outputOf(stage)));
    for (const [stage, result] of pending) results.set(stage, await result);
    const ordered = stages.map((stage) => results.get(stage) as StageResult);
    for (const stage of stages) printStage(results.get(stage) as StageResult, outputOf(stage));
    return { stages: ordered, wallMs: performance.now() - started };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Start `stage` writing to `output`, and answer how it ended. */
function startChild(stage: ChildStage, output: string, scratch: string): Promise<StageResult> {
  const timeFile = join(scratch, `${stage.name}.time`);
  const out = openSync(output, "w");
  const time = openSync(timeFile, "w");
  const started = performance.now();
  const child = spawn(process.execPath, ["-e", TIMER_PROGRAM, stage.command, ...stage.args], { cwd: stage.cwd, env: stage.env ?? process.env, stdio: ["ignore", out, out, time] });
  closeSync(out);
  closeSync(time);
  return new Promise((resolve) => settleChild(child, (status) => resolve({ name: stage.name, status, ms: timeOf(timeFile) ?? performance.now() - started })));
}

/** Call `done` once with how `child` ended: its exit status, 1 when it was killed, or 1 when it could not start. */
function settleChild(child: ChildProcess, done: (status: number) => void): void {
  let settled = false;
  const settle = (status: number): void => {
    if (!settled) done(status);
    settled = true;
  };
  child.on("error", () => settle(1));
  child.on("close", (code) => settle(code ?? 1));
}

/** The milliseconds the timer program wrote to `file`, or null when it wrote none. */
function timeOf(file: string): number | null {
  const ms = Number.parseFloat(readFileSync(file, "utf8"));
  return Number.isFinite(ms) ? ms : null;
}

/** Run `stage` here, its output going to `output`. A stage that throws has failed, and says why in its output. */
function runInline(stage: InlineStage, output: string): StageResult {
  const out = openSync(output, "w");
  const started = performance.now();
  let status: number;
  try {
    status = withConsoleTo(out, () => stage.run(out));
  } catch (cause) {
    writeSync(out, `${(cause as Error).stack ?? String(cause)}\n`);
    status = 1;
  } finally {
    closeSync(out);
  }
  return { name: stage.name, status, ms: performance.now() - started };
}

/** Run `run` with what it prints through `console` going to the file `out`. */
function withConsoleTo<T>(out: number, run: () => T): T {
  const kept = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const toFile = (...args: unknown[]): void => void writeSync(out, `${format(...args)}\n`);
  Object.assign(console, { log: toFile, info: toFile, warn: toFile, error: toFile });
  try {
    return run();
  } finally {
    Object.assign(console, kept);
  }
}

/** The heading of a stage that took `ms`, and then what it wrote to `output`. */
function printStage(result: StageResult, output: string): void {
  console.log(`\n== ${result.name} == (${seconds(result.ms, 1)} s)`);
  process.stdout.write(readFileSync(output));
}

/** `ms` as seconds, to `digits` decimals. */
const seconds = (ms: number, digits: number): string => (ms / 1000).toFixed(digits);

/** The last line of a run: whether it passed, how long it took, and how long each stage did. */
export function describeRun(run: StagedRun): string {
  const failed = failedStages(run);
  const times = run.stages.map((stage) => `${stage.name} ${seconds(stage.ms, 0)} s`).join(", ");
  const how = failed.length === 0 ? "passed" : `FAILED: ${failed.join(", ")}`;
  return `check:changed: ${how} in ${seconds(run.wallMs, 0)} s (${times})`;
}

/** The file in the suite-slot directory that gets one line for each `check:changed` run. */
export const CHECK_LOG = "check-changed.log";

/** What one run leaves in {@link CHECK_LOG}: the label that names its ticket, the test files it ran, and whether the selection fell back to the whole suite. */
export interface RunRecord { at: number; label: string; run: StagedRun; testFiles: number; mode: "fallback" | "selected" }

const RECORDED_STAGES = ["lint", "typecheck", "tests"] as const;

/**
 * Append the line for `record` to {@link CHECK_LOG} in `dir`: its time, label, wall milliseconds, the milliseconds of lint, typecheck and tests, the test files that ran, `fallback` or `selected`, and
 * `passed` or `failed`, separated by tabs. A `dir` that does not exist is a machine with no suite slots, and nothing is written. A line that cannot be written is said on `write`, and the run goes on.
 */
export function recordRun(dir: string, record: RunRecord, write: (text: string) => void = (text) => process.stderr.write(text)): void {
  if (!existsSync(dir)) return;
  const stageMs = RECORDED_STAGES.map((name) => Math.round(record.run.stages.find((stage) => stage.name === name)?.ms ?? 0));
  const outcome = failedStages(record.run).length === 0 ? "passed" : "failed";
  const fields = [new Date(record.at).toISOString(), record.label, Math.round(record.run.wallMs), ...stageMs, record.testFiles, record.mode, outcome];
  try {
    appendFileSync(join(dir, CHECK_LOG), `${fields.join("\t")}\n`);
  } catch (cause) {
    write(`check:changed: could not record this run in ${join(dir, CHECK_LOG)}: ${(cause as Error).message}\n`);
  }
}
