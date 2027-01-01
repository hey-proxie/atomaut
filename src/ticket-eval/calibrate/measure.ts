/**
 * One case measured: its two trees are laid out, the test files are read from the plan of the merged solution, both trees are run and their tests sorted, and the scoring is proved by running them
 * again and judging them as a trial is judged. A case ends as soon as its answer cannot change.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { withoutInstall } from "../capture/code-host.ts";
import { layOut } from "../run/box.ts";
import { removeTree } from "../run/leftovers.ts";
import { isMergedApplied } from "../run/prepare.ts";
import type { Box, CaseInput, ReadyCase, RunContext } from "../run/run.types.ts";
import { isPassingRun } from "../run/scoring/passing-run.ts";
import type { TestRun } from "../run/scoring/scoring.types.ts";
import { overlayScript, runTests, SUITE_CONFIG, TESTING } from "../run/scoring/test-run.ts";
import { inWall } from "../run/wall.ts";
import type { CasePlan, Finding, LogFile, Measuring, PlannedTests, ProofAsk, RunName, Sorted, TreeName, TreeRun, Trees } from "./calibrate.types.ts";
import { isTestFile, plannedTests } from "./plan-output.ts";
import { sortTests, unsteadyTests, withErrorLines } from "./sort-tests.ts";
import { ticketTestAmong } from "./ticket-tests.ts";

const WORKERS = 2;
/** A whole suite with two workers would not fit a measurement's time. */
const WHOLE_SUITE_WORKERS = 6;
const PLAN_MS = 10 * 60_000;

/** A case that cannot be scored, for the reason in its message. */
export class UnscorableError extends Error {
  override readonly name = "UnscorableError";
}

const NOTHING: Finding = {
  method: "tests", reason: null, isWholeSuite: false, workers: WORKERS, testFiles: [], targets: [], guards: [], setAside: [], cleanFiles: [], proof: { merged: null, base: null },
};

/** The finding of a case that was not measured, for `reason`. */
export const unmeasured = (reason: string): Finding => ({ ...NOTHING, reason });

/**
 * Lays out the two trees of `ready` and reads which tests are run on them. THROWS `UnscorableError` when that cannot be done.
 * @param ready the case, made ready
 * @param jobs the most workers a run may have
 * @param context what every case shares
 */
export async function planCase(ready: ReadyCase, jobs: number, context: RunContext): Promise<CasePlan> {
  const trees = treesOf(ready, context);
  if (!isMergedApplied(ready.input.folder, trees.merged.tree, context)) throw new UnscorableError("the merged diff does not apply to the pre-work commit");
  const plan = { ready, trees, heldOutFiles: heldOutTestFiles(ready.input, trees.merged.tree), files: [], isWholeSuite: false };
  if (!existsSync(join(ready.tree, SUITE_CONFIG))) return { ...plan, method: "recipe", workers: 1 };
  keepMergedConfig(ready, trees.merged);
  const run = runOf(await selection(ready, trees.merged, context), plan.heldOutFiles, jobs);
  if (!run.isWholeSuite && run.files.length === 0) throw new UnscorableError("no test file is selected for the merged solution");
  return { ...plan, method: "tests", ...run };
}

/** What is run for the planned `files`, or the whole suite (`isWholeSuite`): with the `heldOutFiles` besides, and never with more workers than `jobs`. */
function runOf({ isWholeSuite, files }: PlannedTests, heldOutFiles: readonly string[], jobs: number) {
  const named = isWholeSuite ? [] : [...new Set([...heldOutFiles, ...files])].toSorted((a, b) => a.localeCompare(b));
  return { isWholeSuite, files: named, workers: Math.min(isWholeSuite ? WHOLE_SUITE_WORKERS : WORKERS, jobs) };
}

/** Removes the trees a plan laid out for the case `key`, under the `work` folder. */
export function removeTrees({ key }: CaseInput, { work }: RunContext): void {
  for (const name of ["merged", "base"] as const) removeTree(treeFolder(work, key, name));
}

const treeFolder = (work: string, key: string, name: TreeName): string => join(work, "c", `${key}-${name.slice(0, 1)}`);

function treesOf(ready: ReadyCase, context: RunContext): Trees<Box> {
  const treeOf = (name: TreeName) => layOut(treeFolder(context.work, ready.input.key, name), { ready }, context);
  return { merged: treeOf("merged"), base: treeOf("base") };
}

/** The test files the `testsDiff` of a case changes and the merged `tree` still has. */
function heldOutTestFiles({ testsDiff }: CaseInput, tree: string): string[] {
  const paths = testsDiff.matchAll(/^diff --git a\/\S+ b\/(\S+)/gm).map(([, path]) => path);
  return [...new Set(paths)].filter((path) => isTestFile(path) && existsSync(join(tree, path)));
}

/** Puts the runner's config of the `merged` work among the `heldOut` files, so both trees and every trial run with it. */
function keepMergedConfig({ heldOut }: ReadyCase, merged: Box): void {
  mkdirSync(join(heldOut, dirname(SUITE_CONFIG)), { recursive: true });
  cpSync(join(merged.tree, SUITE_CONFIG), join(heldOut, SUITE_CONFIG));
}

/** The tests `check:changed` would run for the `merged` solution of `ready`, asked in `context`. */
async function selection(ready: ReadyCase, merged: Box, context: RunContext): Promise<PlannedTests> {
  const testing = context.host.testing ?? TESTING;
  const wall = { ...merged.wall, readable: [...merged.wall.readable, ...testing.readable, ready.heldOut], cwd: merged.tree };
  const ran = await context.launch(inWall(wall, ["/bin/sh", "-c", `${overlayScript(ready)} && exec "$@"`, "plan", ...testing.plan], PLAN_MS));
  writeLog(context, ready, { name: "plan.log", text: `${ran.stdout}${ran.stderr}` });
  const planned = ran.status === 0 ? plannedTests(ran.stdout) : null;
  if (planned === null) throw new UnscorableError("check:changed gave no plan of the tests for the merged solution");
  return planned;
}

function writeLog({ logs }: RunContext, { input }: ReadyCase, { name, text }: LogFile): void {
  writeFileSync(join(logs, `${input.key}-${name}`), text, { mode: 0o600 });
}

/** The finding on a planned case, its `plan`, as `measuring` says. THROWS `UnscorableError` when a run of it says nothing. */
export async function measureCase(plan: CasePlan, measuring: Measuring): Promise<Finding> {
  return plan.method === "recipe" ? recipeFinding(plan, measuring) : testsFinding(plan, measuring);
}

/** A repository whose runner says nothing of single tests: the whole recipe of the `plan` must pass on the merged solution and fail on the base, run as `measuring` says. */
async function recipeFinding(plan: CasePlan, measuring: Measuring): Promise<Finding> {
  const { merged, base } = await onBoth(measuring, (name) => recipeOn(plan, name, measuring.context));
  const reason = merged && !base ? null : "the check recipe does not pass on the merged solution and fail on the base";
  return { ...NOTHING, method: "recipe", workers: 1, proof: proofsOf({ merged, base }), reason };
}

/** Whether the check recipe of `ready` passes on the tree `name` of `trees`, run by `context`. */
async function recipeOn({ ready, trees }: CasePlan, name: TreeName, context: RunContext): Promise<boolean> {
  const { wall, tree } = trees[name];
  const script = `${overlayScript(ready)} && ${withoutInstall(ready.input.check as string)}`;
  const readable = [...wall.readable, ready.heldOut];
  const ran = await context.launch(inWall({ ...wall, readable, cwd: tree }, ["/bin/sh", "-c", script], ready.input.trialMinutes * 60_000));
  writeLog(context, ready, { name: `${name}.log`, text: `${ran.stdout}${ran.stderr}` });
  if (ran.isTimedOut) throw new UnscorableError(`it ran out of time (the recipe on the ${name} tree)`);
  return ran.status === 0;
}

/** Runs `run` on both trees, side by side when there is room for both (`isSideBySide`). */
async function onBoth<T>({ isSideBySide }: Measuring, run: TreeRun<T>): Promise<Trees<T>> {
  if (isSideBySide) {
    const [merged, base] = await Promise.all([run("merged"), run("base")]);
    return { merged, base };
  }
  const merged = await run("merged");
  return { merged, base: await run("base") };
}

/** What the `merged` and `base` trees scored, from whether each passes. */
function proofsOf({ merged, base }: Trees<boolean>): Finding["proof"] {
  const proofs = ["failed", "passed"] as const;
  return { merged: proofs[Number(merged)], base: proofs[Number(base)] };
}

async function testsFinding(plan: CasePlan, measuring: Measuring): Promise<Finding> {
  const first = await round(plan, measuring, 1);
  const sorted = withErrorLines(sortTests({ ...first, heldOutFiles: plan.heldOutFiles, unsteady: new Set() }), [first.merged, first.base]);
  const refused = refusalOf(plan, sorted, first);
  if (refused !== null) return findingOf(plan, sorted, { reason: refused });
  const second = await round(plan, measuring, 2);
  const unsteady = unsteadyTests(first, second);
  if (unsteady.size === 0) return proved(plan, sorted, second);
  return provedAgain({ plan, measuring, first, second, unsteady });
}

/** Sorts the `first` runs of the `plan` again without the `unsteady` tests, which differed in the `second`, and proves that sorting with a third run, made as `measuring` says. */
async function provedAgain({ plan, measuring, first, second, unsteady }: ProofAsk): Promise<Finding> {
  const runs = [first.merged, first.base, second.merged, second.base];
  const steady = withErrorLines(sortTests({ ...first, heldOutFiles: plan.heldOutFiles, unsteady }), runs);
  const refused = refusalOf(plan, steady, first);
  return refused === null ? proved(plan, steady, await round(plan, measuring, 3)) : findingOf(plan, steady, { reason: refused });
}

/** Run `number` of both trees of the `plan`, made as `measuring` says, each report kept with the run's logs. */
async function round(plan: CasePlan, measuring: Measuring, number: number): Promise<Trees<TestRun>> {
  return onBoth(measuring, (name) => runOn(plan, measuring.context, { name, number }));
}

/** Run `number` of the tree `name` of the `plan`, by `context`. */
async function runOn(plan: CasePlan, context: RunContext, { name, number }: RunName): Promise<TestRun> {
  const { run, isTimedOut, output } = await runTests(plan.trees[name], plan.ready, { files: plan.files, workers: plan.workers, context });
  writeLog(context, plan.ready, { name: `${name}-${number}.log`, text: output });
  writeLog(context, plan.ready, { name: `${name}-${number}.json`, text: JSON.stringify(run === null ? null : run.values().toArray()) });
  if (isTimedOut) throw new UnscorableError(`it ran out of time (run ${number} of the ${name} tree)`);
  if (run === null) throw new UnscorableError(`run ${number} of the ${name} tree gave no test report`);
  return run;
}

/** Why the `sorted` tests of `plan` make no scoring, or null. The names are read from `runs` and the sources from the trees. */
function refusalOf(plan: CasePlan, sorted: Sorted, runs: Trees<TestRun>): string | null {
  const names = new Map([...runs.base, ...runs.merged]);
  const own = ticketTestAmong(sorted.setAside, { heldOutFiles: plan.heldOutFiles, names, before: sourceIn(plan.ready.tree), after: sourceIn(plan.trees.merged.tree) });
  if (own !== null) return `a test of the ticket was set aside: ${own.title === "" ? own.file : `${own.file} > ${own.title}`}`;
  return sorted.targets.length === 0 ? "no test fails on the base and passes on the merged solution" : null;
}

const sourceIn = (tree: string) => (file: string): string | null => (existsSync(join(tree, file)) ? readFileSync(join(tree, file), "utf8") : null);

/** The `sorted` scoring of the `plan`, judged on the `runs` that prove it as a trial is judged. */
function proved(plan: CasePlan, sorted: Sorted, runs: Trees<TestRun>): Finding {
  const isMergedPassing = isPassingRun(sorted, runs.merged);
  const isBasePassing = isPassingRun(sorted, runs.base);
  const proof = proofsOf({ merged: isMergedPassing, base: isBasePassing });
  return findingOf(plan, sorted, { proof, reason: isMergedPassing && !isBasePassing ? null : "the results are unsteady" });
}

/** The finding on `sorted`, with the `result` of its refusal or proof, for the `files` and `workers` of the case `ready`. A whole suite (`isWholeSuite`) lists the files that held a target or guard. */
function findingOf({ isWholeSuite, workers, files, ready }: CasePlan, sorted: Sorted, result: Partial<Pick<Finding, "reason" | "proof">>): Finding {
  const listed = [...sorted.targets, ...sorted.guards].map(({ file }) => file);
  const isThere = (file: string) => existsSync(join(ready.tree, file)) || existsSync(join(ready.heldOut, file));
  const testFiles = isWholeSuite ? [...new Set(listed)].toSorted((a, b) => a.localeCompare(b)) : files.filter((file) => isThere(file));
  return { ...NOTHING, ...sorted, ...result, isWholeSuite, workers, testFiles };
}
