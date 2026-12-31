import { mkdtempSync, readFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

import { startChild } from "../check-stages/child-stage.ts";
import { runInline,skipStage } from "../check-stages/inline-stage.ts";
import type { Work } from "../check-stages/inline-stage.types.ts";
import { seconds } from "../check-stages/outcome.ts";
import type { ChildrenRun, ChildStage, Ending, InlineStage, OutputOf, Stage, StagedRun, StageMeans, StageResult, StartChild,TurnRun } from "./check-stages.types.ts";

/** Long enough for the event loop to turn once through its poll phase, where a signal is read. */
const SIGNAL_DELIVERY_MS = 10;

const isChild = (stage: Stage): stage is ChildStage => stage.kind === "child";

const isInline = (stage: Stage): stage is InlineStage => stage.kind === "inline";

/**
 * Run `stages`, every one whatever another does, print each one's output under `== <name> == (<seconds> s)` once all have ended, and answer how each ended.
 *
 * No stage depends on what another produces, so the child stages that wait for none start first and the inline ones run while they do, in their order. A stage with `after` waits for those children to end, because they
 * do not fit in a worker command's memory together (HEY-416, HEY-633). Each stage writes to a file of its own, never a pipe:
 * an inline stage blocks this process's event loop, and a piped child that wrote more than the pipe holds would block with it. The output is printed in the order of `stages`, so what a reader sees does
 * not depend on which stage ended first.
 *
 * `SIGTERM` is held off while the stages run (HEY-577). A suite slot that ends a run signals all it started too, so the stages under way end on their own, and this process has to live long enough to print what they
 * said: rstest's `VERDICT` line names the test files that had not finished. No further stage is started, and the run has not passed.
 * @param stages the stages, in the order their output is printed
 * @param start what starts a child stage
 * @returns how each stage ended, and the run's wall time
 * @throws {Error} when a stage's `after` names no child stage of `stages`, or a child stage's names none listed before it, before any stage starts
 */
export async function runStages(stages: readonly Stage[], start: StartChild = startChild): Promise<StagedRun> {
  const scratch = mkdtempSync(join(tmpdir(), "check-changed-"));
  try {
    return await runHoldingSigterm({ scratch, start }, stages);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * {@link runIn} with `SIGTERM` noted instead of ending this process.
 * @param means the directory for the stages' output, and what starts a child
 * @param stages the stages to run
 * @returns how each stage ended
 */
async function runHoldingSigterm(means: StageMeans, stages: readonly Stage[]): Promise<StagedRun> {
  const ending: Ending = { isEnded: false };
  const note = (): void => { ending.isEnded = true; };
  process.on("SIGTERM", note);
  return runThenRelease(() => runIn(means, stages, ending), note);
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
 * Run `stages` with their output files in the directory `means.scratch`.
 * @param means the directory for the stages' output, and what starts a child
 * @param stages the stages to run
 * @param ending whether the run has been told to end
 * @returns how each stage ended
 */
async function runIn(means: StageMeans, stages: readonly Stage[], ending: Ending): Promise<StagedRun> {
  requireAwaitedChildren(stages);
  const started = performance.now();
  const outputOf: OutputOf = (stage): string => join(means.scratch, `${stage.name}.out`);
  const children = startChildren(stages.filter(isChild), { ...means, outputOf, ending });
  const inline = await runInTurn(stages.filter(isInline), { children, outputOf, ending });
  const finished = [...inline, ...(await Promise.all(children.values()))];
  const results = stages.map((stage) => finished.find((result) => result.name === stage.name) ?? { name: stage.name, status: 1, ms: 0 });
  for (const [at, result] of results.entries()) printStage(result, outputOf(stages[at]));
  await signalsDelivered();
  return { stages: results, wallMs: performance.now() - started, ...(ending.isEnded && { isEnded: true }) };
}

/** The names of the stages `stage` waits for. */
const awaitedBy = (stage: Stage): readonly string[] => [stage.after ?? []].flat();

/**
 * Throw when a stage waits for a child stage that `stages` does not hold, or a child stage for one not listed before it: a renamed or moved stage would otherwise bring the overlap back without a word.
 * @param stages the stages to run
 */
function requireAwaitedChildren(stages: readonly Stage[]): void {
  const childNames = stages.filter(isChild).map((stage) => stage.name);
  for (const stage of stages) requireStartable(stage, childNames);
}

/** Throw when `stage` waits for a name that is not in `childNames`, those of the child stages in their order, or, being a child itself, for one that is not listed before it. */
function requireStartable(stage: Stage, childNames: readonly string[]): void {
  const startable = isChild(stage) ? childNames.slice(0, childNames.indexOf(stage.name)) : childNames;
  const unknown = awaitedBy(stage).find((name) => !startable.includes(name));
  if (unknown !== undefined) throw new Error(`check:changed: the ${stage.name} stage starts after "${unknown}", which names no child stage${isChild(stage) ? " listed before it" : ""}`);
}

/** A signal that came while a stage blocked the event loop is delivered on its next turn, which this waits for. */
const signalsDelivered = (): Promise<void> => setTimeout(SIGNAL_DELIVERY_MS);

/**
 * Start the child `stages`: each with no `after` at once, and each with one once those have ended, unless the run has been told to end by then.
 * @param stages the child stages, in their order
 * @param run the run they are part of
 * @returns how each ends, by its name
 */
function startChildren(stages: readonly ChildStage[], run: ChildrenRun): ReadonlyMap<string, Promise<StageResult>> {
  const children = new Map<string, Promise<StageResult>>();
  for (const stage of stages) children.set(stage.name, startChildInTurn(stage, run, children));
  return children;
}

/**
 * Start the child `stage`: at once when it waits for none, else in its turn after those of `children` it names.
 * @param stage the child stage
 * @param run the run it is part of
 * @param children how each child listed before it ends, by its name
 * @returns how it ends
 */
function startChildInTurn(stage: ChildStage, run: ChildrenRun, children: TurnRun["children"]): Promise<StageResult> {
  const { scratch, start, outputOf, ending } = run;
  const begin = (): Promise<StageResult> => start(stage, outputOf(stage), scratch);
  return awaitedBy(stage).length === 0 ? begin() : inTurn(stage, begin, { children, outputOf, ending });
}

/**
 * Run the inline `stages` one after another, each one that has `after` once those children have ended, and none once the run has been told to end.
 * @param stages the inline stages, in their order
 * @param run the run they are part of
 * @param run.children how each started child ends, by its name
 * @param run.outputOf the file a stage's output goes to
 * @param run.ending whether the run has been told to end
 * @returns how each inline stage ended
 */
async function runInTurn(stages: readonly InlineStage[], { children, outputOf, ending }: TurnRun): Promise<StageResult[]> {
  const results: StageResult[] = [];
  for (const stage of stages) results.push(await inTurn(stage, () => runInline(stage, outputOf(stage)), { children, outputOf, ending }));
  return results;
}

/**
 * Run `stage` once the children it waits for have ended, unless the run has been told to end by then.
 * @param stage the child or inline stage whose turn it is
 * @param begin what runs it
 * @param run the run it is part of
 * @param run.children how each started child ends, by its name
 * @param run.outputOf the file a stage's output goes to
 * @param run.ending whether the run has been told to end
 * @returns how it ended
 */
async function inTurn(stage: Stage, begin: Work<StageResult | Promise<StageResult>>, { children, outputOf, ending }: TurnRun): Promise<StageResult> {
  await Promise.all(awaitedBy(stage).map((name) => children.get(name)));
  await signalsDelivered();
  return ending.isEnded ? skipStage(stage, outputOf(stage)) : begin();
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
