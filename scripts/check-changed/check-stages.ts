import { mkdtempSync, readFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

import { startChild } from "../check-stages/child-stage.ts";
import { runInline,skipInline } from "../check-stages/inline-stage.ts";
import type { Work } from "../check-stages/inline-stage.types.ts";
import { seconds } from "../check-stages/outcome.ts";
import type { ChildStage, Ending, InlineRun, InlineStage, OutputOf, Stage, StagedRun, StageResult } from "./check-stages.types.ts";

/** Long enough for the event loop to turn once through its poll phase, where a signal is read. */
const SIGNAL_DELIVERY_MS = 10;

const isChild = (stage: Stage): stage is ChildStage => stage.kind === "child";

const isInline = (stage: Stage): stage is InlineStage => stage.kind === "inline";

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
 * Print the heading of the stage that ended as `result`, and then what it wrote to `output`.
 * @param result how the stage ended
 * @param output the file its output is in
 */
function printStage(result: StageResult, output: string): void {
  console.log(`\n== ${result.name} == (${seconds(result.ms, 1)} s)`);
  process.stdout.write(readFileSync(output));
}

export type { Stage } from "./check-stages.types.ts";
