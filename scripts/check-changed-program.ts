import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { statSync, writeSync } from "node:fs";
import { join } from "node:path";

import { scanFiles } from "../.github/scripts/leak-scan.ts";
import { settleStamp, treeOfWorkingCopy } from "../src/lib/test-runs/check-stamp.ts";
import type { CheckedRun } from "../src/lib/test-runs/check-stamp.types.ts";
import { changesetPackageProblems } from "../src/lib/versions/changeset-packages.ts";
import { startLeased } from "../src/suite-slots/leased-start.ts";
import { labelWithTicket } from "../src/suite-slots/suite-slot-record.ts";
import { isInsideSlot, runUnderSlot, slotDirectory, SuiteSlotRefusal } from "../src/suite-slots/suite-slots-program.ts";
import { SPAWN_LIMIT_ENV } from "../src/test-host/test-spawn-count-preload.ts";
import type { CheckArguments, ChecksInput, ExecuteBy, PlanOptions, RstestSpawn, RunActs, RunOptions, SettleInput } from "./check-changed.types.ts";
import type { CheckPlan } from "./check-plan.types.ts";
import { describeRun, failedStages, recordRun, runStages } from "./check-stages.ts";
import type { Stage, StagedRun } from "./check-stages.types.ts";
import { eslintArguments, eslintEntryOf, LINT_TARGETS, lintCacheDirectory, lintCacheKey, removeStaleLintCaches } from "./lint-cache.ts";
import type { Fallback, LintScope, SelectedTest, TestSelection } from "./rstest/index.types.ts";
import { describeReuse, runWithReuse, SUMMARY_REPORT_ENV } from "./test-reuse.ts";
import type { ReusePlan } from "./test-reuse.types.ts";
import { workerArguments } from "./test-workers.ts";
import { describeTypedLint, typedLintStage } from "./typed-lint.ts";
import { publishCaches, seedCaches } from "./warm-caches.ts";
export type { RunActs } from "./check-changed.types.ts";

const RSTEST_CONFIG = "scripts/rstest/rstest.config.ts";
/**
 * The script that makes the plan, in a process of its own (`check-plan.ts` says why). Its path is assembled with `join`: the test selection follows that, so a change to the planner selects this file's tests, and
 * `readImportsOf` does not, so the test of what this process loads does not count the planner.
 */
const PLANNER = join(import.meta.dirname, "check-plan.ts");
/** A plan is about 1 MB of JSON, which is where `spawnSync` stops a child unless told otherwise. */
const PLAN_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The number of changed files, in words that agree with it.
 * @param count the number of changed files
 */
const changedFileCount = (count: number): string => `${count} changed file${count === 1 ? "" : "s"}`;

/** The variables `npm run` adds to a script's environment, since CI runs rstest outside npm, and the mark of an rstest worker: the toolchain writes no report for a run made inside one, and this run is held to its report. */
const OUTER_RUN_ENV_NAME = /^(npm_|INIT_CWD$|RSTEST_WORKER_ID$)/;

/** Run `check:changed` with `argv` in the checkout at `root`: inside one of the host's suite slots when {@link needsSlot} says one is needed, and as it is otherwise. `acts` stand for the real ones in a test. */
export async function entry(argv: readonly string[], root: string, acts?: RunActs): Promise<number> {
  if (needsSlot(argv, process.env, process.platform)) return runLeasedInSlot(root);
  if (process.platform !== "linux" && !isInsideSlot(process.env)) console.error("check:changed: not on Linux, so no host suite slot is taken (A11-513)");
  return main(argv, root, { record: { dir: slotDirectory(process.env), label: labelWithTicket(`check:changed (${root})`, process.env) }, acts });
}

/**
 * THE WHOLE RUN TAKES ONE OF THE HOST'S SUITE SLOTS, AT `nice -n 15 ionice -c 3` (A11-513), AS a11ign's `verify` DOES (#3536). Every ticket run calls this, and nothing limited how many ran
 * at once: on 2026-12-05 three suites and two typechecks ran together on the 16-core host, its load stood near 30 for over 25 minutes, and the board started nothing. The run re-starts ITSELF
 * under the slot (`src/suite-slots/suite-slots.ts`), so lint, typecheck and tests are all inside it, and the child, which has `ATOMAUT_SUITE_SLOT` set, does the work. A plan run (`--plan`) runs nothing
 * and takes no slot; a runner (`CI` set) is not this host, and `runUnderSlot` runs it as it is. Off Linux there is no host to share (`flock` and `ionice` are Linux's), so a contributor's
 * machine runs without a slot and says so. A slot is needed for these `argv` on this `platform` unless `environment` shows the run is already inside one.
 * @param argv the arguments after the script's name
 * @param environment the environment the run is started with
 * @param platform the platform the run is on
 * @returns whether the run needs a suite slot
 */
export function needsSlot(argv: readonly string[], environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return platform === "linux" && !isInsideSlot(environment) && parseArguments(argv)?.plan !== true;
}

/**
 * The arguments of `argv` the CLI takes: `--plan`, `--fresh` (run every selected test, reuse none) and `--base <ref>`. Returns null for anything else, including a `--base` with no ref. `fresh` is there only when it was given.
 * pnpm hands the script a literal `--`, which is skipped.
 * @param argv the arguments after the script's name
 */
export function parseArguments(argv: readonly string[]): CheckArguments | null {
  let base: string | undefined;
  const flags = new Set<string>();
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === "--") continue;
    if (argv[at] === "--plan" || argv[at] === "--fresh") flags.add(argv[at]);
    else if (argv[at] === "--base" && argv[at + 1] !== undefined) base = argv[++at];
    else return null;
  }
  return { plan: flags.has("--plan"), base, ...(flags.has("--fresh") && { fresh: true as const }) };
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

/** The plan for the change in the checkout at `root`, made by {@link PLANNER} with the caller's environment: since `base` when one is named, and reusing no pass when `fresh`. */
export function planInChild(root: string, { base, fresh }: PlanOptions): CheckPlan {
  const arguments_ = [...process.execArgv, PLANNER, root, ...(base === undefined ? [] : [`--base=${base}`]), ...(fresh === true ? ["--fresh"] : [])];
  return readPlan(spawnSync(process.execPath, arguments_, { encoding: "utf8", maxBuffer: PLAN_MAX_BYTES }));
}

/**
 * The plan the `planner` process wrote, after passing on what it said on stderr. One that did not end well, or wrote no plan, fails the run here, before any stage: planning in this process instead would bring the
 * memory back without a word.
 * @param planner how the process ended and what it wrote
 */
export function readPlan(planner: Pick<SpawnSyncReturns<string>, "status" | "signal" | "error" | "stdout" | "stderr">): CheckPlan {
  const { status, signal, error, stdout, stderr } = planner;
  if (error !== undefined) throw new Error(`check:changed could not plan: ${error.message}\n${stderr ?? ""}`, { cause: error });
  if (status !== 0) throw new Error(`check:changed could not plan: ${signal === null ? `exit ${status}` : `ended by ${signal}`}\n${stderr}`);
  process.stderr.write(stderr);
  return parsePlan(stdout, stderr);
}

/** The plan in `stdout`; a text that is none throws, with what the planner said on `stderr`. */
function parsePlan(stdout: string, stderr: string): CheckPlan {
  try {
    return JSON.parse(stdout) as CheckPlan;
  } catch (error) {
    throw new Error(`check:changed could not plan: the planner wrote no plan it can read\n${stderr}`, { cause: error });
  }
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

/**
 * Run lint, typecheck, the changeset check, the leak scan, the typed lint and the tests ({@link stagesOf}), every one whatever another does, so a single run reports every failure.
 * @param root the checkout to check
 * @param plan what to run
 * @returns how each stage ended
 */
export function executePlan(root: string, plan: CheckPlan): Promise<StagedRun> {
  return runStages(stagesOf(root, plan));
}

/**
 * The stages of `plan`, in the order their output is printed. They run side by side, except that a typed lint with a file starts once typecheck and a lint that is a program have ended, and the tests once typecheck
 * has, after the typed lint: `tsc`, ESLint and rstest's own process, bundling the test files, each take gigabytes, and a worker's command is stopped for two of them together (HEY-416). The typecheck covers the whole program, because a type error is in the file that uses the changed one.
 * @param root the checkout to check
 * @param plan what to run
 * @returns the stages
 */
export function stagesOf(root: string, plan: CheckPlan): Stage[] {
  const lint = lintStage(root, plan.lint);
  return [
    lint,
    { kind: "child", name: "typecheck", command: "npm", args: ["run", "--silent", "typecheck"], cwd: root },
    { kind: "inline", name: "changesets", run: (out) => checkChangesets(root, out) },
    { kind: "inline", name: "leaks", run: (out) => checkLeaks(root, plan.changed, out) },
    typedLintStage({ root, changed: plan.changed, after: lint.kind === "child" ? ["typecheck", "lint"] : ["typecheck"] }),
    { kind: "inline", name: "tests", after: "typecheck", run: (out) => runTests(root, plan, out) },
  ];
}

/** The `changesets` stage of the checkout at `root`: each problem goes to the file `out`, and any makes it fail. A change of only a changeset selects no test, so the suite's own test would not run here (HEY-303). */
export function checkChangesets(root: string, out: number): number {
  const problems = changesetPackageProblems(root);
  for (const problem of problems) writeSync(out, `${problem}\n`);
  return problems.length === 0 ? 0 : 1;
}

/**
 * The `leaks` stage: CI's leak scan over the changed files, before they are pushed to a public repository. The whole tree is CI's, because a checkout also holds ignored files that are never pushed.
 * @param root the checkout to read
 * @param changed the files the change touches, relative to `root`; one it removed is passed over
 * @param out the file each refusal line goes to
 * @returns 0 when no changed file holds a leak, else 1
 */
export function checkLeaks(root: string, changed: readonly string[], out: number): number {
  const present = changed.filter((file) => statSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true);
  const { leaks } = scanFiles(root, present);
  for (const leak of leaks) writeSync(out, `${leak}\n`);
  return leaks.length === 0 ? 0 : 1;
}

/**
 * The lint stage: nothing to run when no file is in scope, else ESLint over the changed files, or the whole tree on a fallback, with the cache keyed by its inputs.
 * The cache is keyed by the config and the data it reads, the lockfile and the plugin versions, so none of them can leave a stale pass.
 * @param root the checkout to lint
 * @param scope what to lint
 * @returns the stage
 */
function lintStage(root: string, scope: LintScope): Stage {
  if (scope.kind === "files" && scope.files.length === 0) return { kind: "inline", name: "lint", run: () => 0 };
  const key = lintCacheKey(root);
  removeStaleLintCaches(root, key);
  const targets = scope.kind === "fallback" ? LINT_TARGETS : scope.files;
  return { kind: "child", name: "lint", command: process.execPath, args: eslintArguments({ root, eslintEntry: eslintEntryOf(root), targets }, key), cwd: root };
}

/**
 * How many test files `plan` runs: the whole suite on a fallback that reuses nothing, else the selected tests it does not skip.
 * @param plan what to run
 * @returns the number of test files
 */
export function testFilesRun(plan: CheckPlan): number {
  if (plan.reuse === undefined) return plan.tests.kind === "fallback" ? plan.suite : plan.tests.tests.length;
  return plan.tests.kind === "fallback" && plan.reuse.reused.length === 0 ? plan.suite : plan.reuse.run.length;
}

/**
 * Run the tests of the plan that are not reused, or the whole suite when the selection fell back and none is. The runner gives them their fixture project (`runWithReuse` keeps the record).
 * @param root the checkout to test
 * @param plan what to run
 * @param out the file descriptor the output goes to
 * @returns the exit status
 */
function runTests(root: string, plan: CheckPlan, out: number): number {
  const run = (files: readonly string[], summaryPath: string): number | null => spawnRstest({ root, files, env: { ...suiteEnvironment(process.env, summaryPath), ...spawnLimitEnvironment(process.platform) }, out });
  return runWithReuse({ root, selection: plan.tests, reuse: plan.reuse, run, say: (line) => writeSync(out, `${line}\n`) });
}

/** Run rstest in the checkout at `root` on `files` (the whole suite when there are none) with `env`, its output going to the file `out`, and answer its exit status, or null when it was killed. */
function spawnRstest({ root, files, env, out }: RstestSpawn): number | null {
  const workers = workerArguments();
  if (workers.length > 0) writeSync(out, `rstest ${workers[0]}: what the memory this command may use holds (HEY-416)\n`);
  return spawnSync(join(root, "node_modules", ".bin", "rstest"), ["run", "--config", RSTEST_CONFIG, ...workers, ...files], { cwd: root, env, stdio: ["inherit", out, out] }).status;
}

/**
 * The environment the suite runs in: the caller's `env` without what `npm run` adds, and with the path rstest is asked to write its report to when `summaryPath` is given.
 * `ATOMAUT_HOST` is passed as it is: the runner lays its own project and watches its files for a write, so a fixture named here would be the only thing watched.
 * @param environment the caller's environment
 * @param summaryPath the file rstest writes its report to, or null for none
 */
export function suiteEnvironment(environment: NodeJS.ProcessEnv, summaryPath: string | null = null): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(environment).filter(([name]) => !OUTER_RUN_ENV_NAME.test(name)));
  return summaryPath === null ? kept : { ...kept, [SUMMARY_REPORT_ENV]: summaryPath };
}

/**
 * What turns the spawn limit on for the suite, as `ci.yml` does: a unit test that starts a program is refused here, before the push, and not by CI a quarter of an hour after it. Only on Linux, where the listed numbers were counted.
 * @param platform the platform the check runs on
 */
export const spawnLimitEnvironment = (platform: NodeJS.Platform): Readonly<Record<string, string>> => (platform === "linux" ? { [SPAWN_LIMIT_ENV]: "1" } : {});

/** The lines that say what the `plan` for the checkout at `root` runs and why. */
export function describePlan(plan: CheckPlan, root: string): string[] {
  return [
    `check:changed against ${plan.base.slice(0, 10)}: ${changedFileCount(plan.changed.length)}`,
    ...lintLinesOf(plan, root),
    "typecheck: the whole program (tsc --noEmit, incremental in node_modules/.cache/tsc)",
    "changesets: every file in .changeset/ names this package",
    "leaks: no changed file holds a private address or a named SSH key file",
    describeSelection(plan.tests, plan.suite),
    ...(plan.reuse === undefined ? [] : [describeReuse(plan.reuse)]),
    ...testLinesOf(plan),
  ];
}

/** The lines of `plan` for the two lints of the checkout at `root`: the cached one, and the typed one over the changed files. */
function lintLinesOf(plan: CheckPlan, root: string): string[] {
  const typed = describeTypedLint(root, plan.changed);
  if (plan.lint.kind === "fallback") return ["lint: FALLBACK, the whole tree", ...plan.lint.fallbacks.map((fallback) => `  ${fallback.path}: ${fallback.why}`), typed];
  return [`lint: ${changedFileCount(plan.lint.files.length)}, cache ${lintCacheDirectory(".", lintCacheKey(root))}`, typed];
}

function testLinesOf(plan: CheckPlan): string[] {
  if (plan.tests.kind === "fallback") return plan.tests.fallbacks.map((fallback) => `  ${fallback.path}: ${fallback.why}`);
  return [...plan.tests.tests.map((test) => describeTest(test, plan.reuse)), ...plan.tests.unreached.map((path) => `  (no test imports or names ${path})`)];
}

/** The line for one selected `test`: why it was selected, and that it is not run again when `reuse` skips it. */
function describeTest(test: SelectedTest, reuse: ReusePlan | undefined): string {
  return `  ${test.file}: ${test.why}${reuse?.reused.includes(test.file) === true ? " (reused: passed in the last run)" : ""}`;
}

/** The one `tests: N of M: <rule>` line every run prints: how many of the `suite` files run, and the rule that chose the `tests`. */
export function describeSelection(tests: TestSelection, suite: number): string {
  if (tests.kind === "fallback") return describeFallback(tests.fallbacks, suite);
  const count = tests.tests.length;
  if (count === 0) return `tests: 0 of ${suite}: no test imports or names a changed file`;
  const readers = tests.tests.filter((test) => test.readsTree).length;
  const read = readers === 0 ? "" : `, and the tests that read the source tree (${readers})`;
  return `tests: ${count} of ${suite}: the tests that import or name a changed file (${count - readers})${read}`;
}

/** The line for a fallback: all of the `suite`, the first of the `fallbacks` that did it, and how many others. */
function describeFallback(fallbacks: readonly Fallback[], suite: number): string {
  const [first, ...others] = fallbacks;
  const more = others.length === 0 ? "" : ` (+${others.length} more)`;
  return `tests: ${suite} of ${suite}: FALLBACK, ${first.path}: ${first.why}${more}`;
}
