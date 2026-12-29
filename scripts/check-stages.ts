import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";
import { format } from "node:util";

import { numberIn } from "../src/lib/values/number-in.ts";
import type { ChildStage, Ending, InlineRun, InlineStage, LineWriter, OutputOf, RestoreConsole, RunRecord, Stage, StagedRun, StageResult, StatusHandler, Work } from "./check-stages.types.ts";
export type { Stage } from "./check-stages.types.ts";

/** What a run that was told to end lists among what failed: it has not passed, whatever its stages say. */
const ENDED = "ended by SIGTERM";
/** Long enough for the event loop to turn once through its poll phase, where a signal is read. */
const SIGNAL_DELIVERY_MS = 10;

/**
 * The names of the stages of `run` that failed, in the order the stages were given, and {@link ENDED} last for a run that was told to end.
 * @param run how the stages ended
 * @returns what failed
 */
export const failedStages = (run: StagedRun): string[] => [...run.stages.filter((stage) => stage.status !== 0).map((stage) => stage.name), ...(run.isEnded === true ? [ENDED] : [])];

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
 * Run `stages`, every one whatever another does, print each one's output under `== <name> == (<seconds> s)` once all have ended, and answer how each ended.
 *
 * No stage depends on what another produces, so the child stages start first and the inline ones run while they do, in their order. An inline stage with `after` waits for those children to end, because they
 * do not fit in a worker command's memory together (HEY-416). Each stage writes to a file of its own, never a pipe:
 * an inline stage blocks this process's event loop, and a piped child that wrote more than the pipe holds would block with it. The output is printed in the order of `stages`, so what a reader sees does
 * not depend on which stage ended first.
 *
 * `SIGTERM` is held off while the stages run (HEY-577). A suite slot that ends a run signals all it started too, so the stages under way end on their own, and this process has to live long enough to print what they
 * said: rstest's `VERDICT` line names the test files that had not finished. No further stage is started, and the run has not passed.
 * @param stages the stages, in the order their output is printed
 * @returns how each stage ended, and the run's wall time
 * @throws {Error} when a stage's `after` names no child stage of `stages`, before any stage starts
 */
export async function runStages(stages: readonly Stage[]): Promise<StagedRun> {
  const scratch = mkdtempSync(join(tmpdir(), "check-changed-"));
  try {
    return await runHoldingSigterm(scratch, stages);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * {@link runIn} with `SIGTERM` noted instead of ending this process.
 * @param scratch the directory for the stages' output
 * @param stages the stages to run
 * @returns how each stage ended
 */
async function runHoldingSigterm(scratch: string, stages: readonly Stage[]): Promise<StagedRun> {
  const ending: Ending = { isEnded: false };
  const note = (): void => { ending.isEnded = true; };
  process.on("SIGTERM", note);
  return runThenRelease(() => runIn(scratch, stages, ending), note);
}

/**
 * Run `run`, and take the `SIGTERM` listener `note` off once it has ended.
 * @param run the run of the stages
 * @param note the listener to take off
 * @returns how each stage ended
 */
async function runThenRelease(run: Work<Promise<StagedRun>>, note: NodeJS.SignalsListener): Promise<StagedRun> {
  try {
    return await run();
  } finally {
    process.off("SIGTERM", note);
  }
}

/**
 * Run `stages` with their output files in the directory `scratch`.
 * @param scratch the directory for the stages' output
 * @param stages the stages to run
 * @param ending whether the run has been told to end
 * @returns how each stage ended
 */
async function runIn(scratch: string, stages: readonly Stage[], ending: Ending): Promise<StagedRun> {
  requireAwaitedChildren(stages);
  const started = performance.now();
  const outputOf: OutputOf = (stage): string => join(scratch, `${stage.name}.out`);
  const children = new Map(stages.filter(isChild).map((stage) => [stage.name, startChild(stage, outputOf(stage), scratch)]));
  const inline = await runInTurn(stages.filter(isInline), { children, outputOf, ending });
  const finished = [...inline, ...(await Promise.all(children.values()))];
  const results = stages.map((stage) => finished.find((result) => result.name === stage.name) ?? { name: stage.name, status: 1, ms: 0 });
  for (const [at, result] of results.entries()) printStage(result, outputOf(stages[at]));
  await signalsDelivered();
  return { stages: results, wallMs: performance.now() - started, ...(ending.isEnded && { isEnded: true }) };
}

/** The names of the stages `stage` waits for: none for a child stage. */
const awaitedBy = (stage: Stage): readonly string[] => (isInline(stage) ? [stage.after ?? []].flat() : []);

/**
 * Throw when a stage waits for a child stage that `stages` does not hold: a renamed stage would otherwise bring the overlap back without a word.
 * @param stages the stages to run
 */
function requireAwaitedChildren(stages: readonly Stage[]): void {
  const children = new Set(stages.filter(isChild).map((stage) => stage.name));
  for (const stage of stages) {
    const unknown = awaitedBy(stage).find((name) => !children.has(name));
    if (unknown !== undefined) throw new Error(`check:changed: the ${stage.name} stage starts after "${unknown}", which names no child stage`);
  }
}

/** A signal that came while a stage blocked the event loop is delivered on its next turn, which this waits for. */
const signalsDelivered = (): Promise<void> => setTimeout(SIGNAL_DELIVERY_MS);

/**
 * Run the inline `stages` one after another, each one that has `after` once those children have ended, and none once the run has been told to end.
 * @param stages the inline stages, in their order
 * @param run the run they are part of
 * @param run.children how each started child ends, by its name
 * @param run.outputOf the file a stage's output goes to
 * @param run.ending whether the run has been told to end
 * @returns how each inline stage ended
 */
async function runInTurn(stages: readonly InlineStage[], { children, outputOf, ending }: InlineRun): Promise<StageResult[]> {
  const results: StageResult[] = [];
  for (const stage of stages) results.push(await inTurn(stage, { children, outputOf, ending }));
  return results;
}

/**
 * Run `stage` once the children it waits for have ended, unless the run has been told to end by then.
 * @param stage the inline stage
 * @param run the run it is part of
 * @param run.children how each started child ends, by its name
 * @param run.outputOf the file a stage's output goes to
 * @param run.ending whether the run has been told to end
 * @returns how it ended
 */
async function inTurn(stage: InlineStage, { children, outputOf, ending }: InlineRun): Promise<StageResult> {
  await Promise.all(awaitedBy(stage).map((name) => children.get(name)));
  await signalsDelivered();
  return ending.isEnded ? skipInline(stage, outputOf(stage)) : runInline(stage, outputOf(stage));
}

/**
 * The result of `stage`, which is not run, saying so in `output`.
 * @param stage the inline stage
 * @param output the file its output goes to
 * @returns a failed result
 */
function skipInline(stage: InlineStage, output: string): StageResult {
  writeFileSync(output, "not run: this run was told to end (SIGTERM)\n");
  return { name: stage.name, status: 1, ms: 0 };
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
function settleChild(child: ChildProcess, done: StatusHandler): void {
  let isSettled = false;
  const settle = (status: number): void => {
    if (!isSettled) done(status);
    isSettled = true;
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
  const ms = numberIn(readFileSync(file, "utf8"));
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
