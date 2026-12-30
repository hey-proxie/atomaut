import { settleStamp, treeOfWorkingCopy } from "../src/lib/test-runs/check-stamp.ts";
import type { CheckedRun } from "../src/lib/test-runs/check-stamp.types.ts";
import { startLeased } from "../src/suite-slots/leased-start.ts";
import { labelWithTicket } from "../src/suite-slots/suite-slot-record.ts";
import { isInsideSlot, runUnderSlot, slotDirectory } from "../src/suite-slots/suite-slots-program.ts";
import { SuiteSlotRefusal } from "../src/suite-slots/suite-slots-program/refusal.ts";
import type { ChecksInput, ExecuteBy,RunActs, RunOptions, SettleInput } from "./check-changed.types.ts";
import { needsSlot, parseArguments } from "./check-changed/arguments.ts";
import type { PlanOptions } from "./check-changed/arguments.types.ts";
import { describePlan } from "./check-changed/describe-plan.ts";
import { planInChild } from "./check-changed/plan-child.ts";
import { executePlan, testFilesRun } from "./check-changed/stages.ts";
import type { CheckPlan } from "./check-plan.types.ts";
import type { StagedRun } from "./check-stages.types.ts";
import { describeRun, failedStages } from "./check-stages/outcome.ts";
import { recordRun } from "./check-stages/run-record.ts";
import { publishCaches, seedCaches } from "./warm-caches.ts";

/** Run `check:changed` with `argv` in the checkout at `root`: inside one of the host's suite slots when {@link needsSlot} says one is needed, and as it is otherwise. `acts` stand for the real ones in a test. */
export async function entry(argv: readonly string[], root: string, acts?: RunActs): Promise<number> {
  if (needsSlot(argv, process.env, process.platform)) return runLeasedInSlot(root);
  if (process.platform !== "linux" && !isInsideSlot(process.env)) console.error("check:changed: not on Linux, so no host suite slot is taken (A11-513)");
  return main(argv, root, { record: { dir: slotDirectory(process.env), label: labelWithTicket(`check:changed (${root})`, process.env) }, acts });
}

/** {@link runInSlot} in the checkout at `root`, under a lease of the board that is asked for first when this run has none (HEY-546): a slot is never held by a run that waits for cores. */
async function runLeasedInSlot(root: string): Promise<number> {
  const leased = await startLeased({ name: "check:changed" });
  return leased ?? (await runInSlot(root));
}

/** Start this same run again under a suite slot, in the checkout at `root`, and answer its exit code. */
async function runInSlot(root: string): Promise<number> {
  try {
    return await runUnderSlot({ command: process.execPath, args: [...process.execArgv, ...process.argv.slice(1)], cwd: root, label: `check:changed (${root})` });
  } catch (error) {
    return slotRefused(error);
  }
}

/** The exit code 2 for a run whose slot was refused, after printing why; a `cause` that is not a refusal is thrown again. */
function slotRefused(cause: unknown): number {
  if (!(cause instanceof SuiteSlotRefusal)) throw cause;
  console.error(cause.message);
  return 2;
}

const liveActs = (): RunActs => ({ plan: planInChild, tree: treeOfWorkingCopy, execute: executePlan, seed: seedCaches, publish: publishCaches });

/** The CLI: `check-changed.ts [--base <ref>] [--plan] [--fresh]`. `--plan` prints what would run and runs nothing. Lint and typecheck run beside the changeset check and the leak scan; the typed lint and the tests start once they may (`check-stages.ts`).
 *
 * A run that passed stamps the tree it started on, and none when a file was edited while it ran, unless the caller named a `--base`, which may hold nothing to check. A failed one removes the stamp
 * (`src/lib/test-runs/check-stamp.ts`): the ticket-mode hook refuses a worker's push of any other tree (HEY-137).
 * CI runs every suite on every push and remains the gate; this run is for a worker, so that it does not re-run everything after each edit.
 * @param argv the arguments after the script's name
 * @param root the checkout to check
 * @param runOptions where to record the run, when it is to be recorded, and the acts that stand for the real ones
 * @returns the exit code: 0 when every stage passed, 1 when one failed, 2 for a usage error
 */
export async function main(argv: readonly string[], root: string, runOptions: RunOptions = {}): Promise<number> {
  const options = parseArguments(argv);
  if (options === null) return usageError();
  const acts = runOptions.acts ?? liveActs();
  const plan = planAndShow(root, options, acts);
  if (options.plan) return 0;
  const tree = treeToStamp(root, acts);
  const at = Date.now();
  return runChecks({ root, plan, stamp: { tree, base: options.base }, at, runOptions, acts });
}

function usageError(): number {
  console.error("usage: npm run check:changed -- [--base <ref>] [--plan] [--fresh]");
  return 2;
}

function planAndShow(root: string, options: PlanOptions, acts: RunActs): CheckPlan {
  const plan = acts.plan(root, options);
  console.log(describePlan(plan, root).join("\n"));
  return plan;
}

async function runChecks(input: ChecksInput): Promise<number> {
  const { root, plan, stamp, at, runOptions, acts } = input;
  acts.seed(root);
  const run = await executeOrUnstamp(root, plan, { stamp, execute: acts.execute });
  const failed = failedStages(run);
  settleRun({ root, plan, stamp: unmovedStamp(root, stamp, acts), run, failed, publish: acts.publish });
  if (runOptions.record !== undefined) recordRun(runOptions.record.dir, { at, label: runOptions.record.label, run, testFiles: testFilesRun(plan), mode: plan.tests.kind });
  return failed.length === 0 ? 0 : 1;
}

/**
 * The `stamp` to settle a run with: one with no tree when the working copy at `root` is no longer the tree the run started on. `acts` reads the tree again. The tests start once typecheck has ended
 * (HEY-416), so they would have run on an edit made meanwhile, and a pass would be stamped on a tree they never ran on.
 */
function unmovedStamp(root: string, stamp: CheckedRun, acts: RunActs): CheckedRun {
  if (stamp.tree === null || stamp.base !== undefined) return stamp;
  const tree = treeToStamp(root, acts);
  if (tree === stamp.tree) return stamp;
  if (tree !== null) console.error("check:changed: no stamp is written: the files changed while the checks ran, so run it again before you push");
  return { ...stamp, tree: null };
}

function settleRun({ root, plan, stamp, run, failed, publish }: SettleInput): void {
  settleStamp(root, failed, stamp);
  publish(root, { typecheck: !failed.includes("typecheck"), wholeTreeLint: plan.lint.kind === "fallback" && !failed.includes("lint") });
  console.log(`\n${describeRun(run)}`);
}

/**
 * Run `plan` in the checkout at `root`. A run that could not even start its stages (a temporary directory that cannot be made, say) checked nothing, so the stamp an earlier pass left is removed
 * before the error goes on.
 * @param root the checkout to check
 * @param plan what to run
 * @param by the plan's runner and the stamp
 * @param by.stamp what the run settles the stamp with: the tree it started on, and the base it was run against
 * @param by.execute runs the plan
 * @returns how each stage ended
 */
async function executeOrUnstamp(root: string, plan: CheckPlan, by: ExecuteBy): Promise<StagedRun> {
  const { stamp, execute } = by;
  try {
    return await execute(root, plan);
  } catch (error) {
    settleStamp(root, ["check:changed"], stamp);
    throw error;
  }
}

/** The tree a pass in the checkout at `root` would be stamped with, made by `acts`, or null when git cannot make one: the checks run all the same, and no stamp is left. */
function treeToStamp(root: string, acts: RunActs): string | null {
  try {
    return acts.tree(root);
  } catch (error) {
    console.error(`check:changed: no stamp will be written, so a ticket worker's push will be refused: ${(error as Error).message}`);
    return null;
  }
}

export type { RunActs } from "./check-changed.types.ts";
