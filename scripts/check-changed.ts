// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: `npm run check:changed` -- one check of the change a worker is making: lint on the changed files, typecheck of the whole program, and the tests that cover it (A11-307)
import { spawnSync } from "node:child_process";
import { existsSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changesetPackageProblems } from "../src/lib/changeset-packages.ts";
import { type CheckedRun, settleStamp, treeOfWorkingCopy } from "../src/lib/check-stamp.ts";
import { sandboxGitEnv } from "../src/lib/git-env.ts";
import { insideSlot, runUnderSlot, slotDirectory, SuiteSlotRefusal } from "../src/suite-slots/suite-slots.ts";
import { labelWithTicket } from "../src/suite-slots/suite-slot-record.ts";
import { describeRun, failedStages, recordRun, runStages, type Stage, type StagedRun } from "./check-stages.ts";
import { eslintArguments, eslintEntryOf, isEntryScript, LINT_TARGETS, lintCacheDirectory, lintCacheKey, removeStaleLintCaches } from "./lint-cache.ts";
import { SPAWN_LIMIT_ENV } from "../src/test-host/test-spawn-count-preload.ts";
import { buildImporterMap, type ImporterMap, loadSources, type SourceText } from "./rstest/import-graph.ts";
import { type Fallback, type LintScope, type SelectedTest, selectLintScope, selectTests, suiteTestFiles, type TestSelection } from "./rstest/select-tests.ts";
import { publishCaches, seedCaches } from "./warm-caches.ts";
import { describeReuse, hashFiles, planReuse, readRecord, type ReusePlan, runWithReuse, SUMMARY_REPORT_ENV } from "./test-reuse.ts";

const SOURCE_FILE = /\.(ts|tsx|mjs|js)$/;
const GRAPH_ROOTS = ["src/", "plugins/", "scripts/"] as const;
const RSTEST_CONFIG = "scripts/rstest/rstest.config.ts";
const DEFAULT_BRANCHES = ["origin/main", "main"] as const;

/** Everything one run decided before it ran anything. */
export interface CheckPlan { base: string; changed: string[]; lint: LintScope; tests: TestSelection; suite: number; reuse?: ReusePlan }

/** `git` in `root` with `args`, its output; a failure throws with what `git` said. */
export const git = (root: string, args: readonly string[]): string => {
  const result = spawnSync("git", args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};
const lines = (text: string): string[] => text.split("\n").filter(Boolean);

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The variables `npm run` adds to a script's environment. CI runs rstest outside npm, so the suite is not run with them. */
const NPM_RUN_ENV_NAME = /^(npm_|INIT_CWD$)/;

/** Run `check:changed` with `argv` in the checkout at `root`: inside one of the host's suite slots when {@link needsSlot} says one is needed, and as it is otherwise. */
async function entry(argv: readonly string[], root: string): Promise<number> {
  if (needsSlot(argv, process.env, process.platform)) return runInSlot(root);
  if (process.platform !== "linux" && !insideSlot(process.env)) console.error("check:changed: not on Linux, so no host suite slot is taken (A11-513)");
  return main(argv, root, { record: { dir: slotDirectory(process.env), label: labelWithTicket(`check:changed (${root})`, process.env) } });
}

/**
 * THE WHOLE RUN TAKES ONE OF THE HOST'S SUITE SLOTS, AT `nice -n 15 ionice -c 3` (A11-513), AS a11ign's `verify` DOES (#3536). Every ticket run calls this, and nothing limited how many ran
 * at once: on 2026-12-05 three suites and two typechecks ran together on the 16-core host, its load stood near 30 for over 25 minutes, and the board started nothing. The run re-starts ITSELF
 * under the slot (`src/suite-slots/suite-slots.ts`), so lint, typecheck and tests are all inside it, and the child, which has `ATOMAUT_SUITE_SLOT` set, does the work. A plan run (`--plan`) runs nothing
 * and takes no slot; a runner (`CI` set) is not this host, and `runUnderSlot` runs it as it is. Off Linux there is no host to share (`flock` and `ionice` are Linux's), so a contributor's
 * machine runs without a slot and says so. A slot is needed for these `argv` on this `platform` unless `env` shows the run is already inside one.
 */
export function needsSlot(argv: readonly string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return platform === "linux" && !insideSlot(env) && parseArguments(argv)?.plan !== true;
}

/**
 * The arguments of `argv` the CLI takes: `--plan`, `--fresh` (run every selected test, reuse none) and `--base <ref>`. Returns null for anything else, including a `--base` with no ref. `fresh` is there only when it was given.
 * pnpm hands the script a literal `--`, which is skipped.
 * @param argv the arguments after the script's name
 */
export function parseArguments(argv: readonly string[]): { plan: boolean; base?: string; fresh?: true } | null {
  let base: string | undefined;
  const flags = new Set<string>();
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === "--") continue;
    if (argv[at] === "--plan" || argv[at] === "--fresh") flags.add(argv[at]);
    else if (argv[at] === "--base" && argv[at + 1] !== undefined) base = argv[++at];
    else return null;
  }
  return { plan: flags.has("--plan"), base, ...(flags.has("--fresh") ? { fresh: true as const } : {}) };
}

/** Start this same run again under a suite slot, in the checkout at `root`, and answer its exit code. */
async function runInSlot(root: string): Promise<number> {
  try {
    return await runUnderSlot({ command: process.execPath, args: [...process.execArgv, ...process.argv.slice(1)], cwd: root, label: `check:changed (${root})` });
  } catch (cause) {
    return slotRefused(cause);
  }
}

/** The exit code 2 for a run whose slot was refused, after printing why; a `cause` that is not a refusal is thrown again. */
function slotRefused(cause: unknown): number {
  if (!(cause instanceof SuiteSlotRefusal)) throw cause;
  console.error(cause.message);
  return 2;
}

/** Where a run leaves the line that says how long each stage took (`check-changed.log`): the directory, and the label that names the run's ticket. A caller that gives none leaves no line. */
export interface RunOptions { record?: { dir: string; label: string } }

/** The CLI: `check-changed.ts [--base <ref>] [--plan] [--fresh]`. `--plan` prints what would run and runs nothing. Lint and typecheck run beside the changeset check and the tests (`check-stages.ts`).
 *
 * A run that passed stamps the tree it started on (a file edited while it ran was not checked), unless the caller named a `--base`, which may hold nothing to check. A failed one removes the stamp
 * (`src/lib/check-stamp.ts`): the ticket-mode hook refuses a worker's push of any other tree (HEY-137).
 * CI runs every suite on every push and remains the gate; this run is for a worker, so that it does not re-run everything after each edit.
 * @param argv the arguments after the script's name
 * @param root the checkout to check
 * @param runOptions where to record the run, when it is to be recorded
 * @returns the exit code: 0 when every stage passed, 1 when one failed, 2 for a usage error
 */
export async function main(argv: readonly string[], root: string, runOptions: RunOptions = {}): Promise<number> {
  const options = parseArguments(argv);
  if (options === null) return usageError();
  const plan = planAndShow(root, options);
  if (options.plan) return 0;
  const tree = treeToStamp(root);
  const at = Date.now();
  return runChecks({ root, plan, stamp: { tree, base: options.base }, at, runOptions });
}

function usageError(): number {
  console.error("usage: npm run check:changed -- [--base <ref>] [--plan] [--fresh]");
  return 2;
}

function planAndShow(root: string, options: { base?: string; fresh?: true }): CheckPlan {
  const plan = planWithReuse(root, mergeBaseOf(root, options.base), { fresh: options.fresh === true });
  console.log(describePlan(plan, root).join("\n"));
  return plan;
}

async function runChecks(input: { root: string; plan: CheckPlan; stamp: CheckedRun; at: number; runOptions: RunOptions }): Promise<number> {
  const { root, plan, stamp, at, runOptions } = input;
  seedCaches(root);
  const run = await executeOrUnstamp(root, plan, stamp);
  const failed = failedStages(run);
  settleRun({ root, plan, stamp, run, failed });
  if (runOptions.record !== undefined) recordRun(runOptions.record.dir, { at, label: runOptions.record.label, run, testFiles: testFilesRun(plan), mode: plan.tests.kind });
  return failed.length === 0 ? 0 : 1;
}

function settleRun({ root, plan, stamp, run, failed }: { root: string; plan: CheckPlan; stamp: CheckedRun; run: StagedRun; failed: string[] }): void {
  settleStamp(root, failed, stamp);
  publishCaches(root, { typecheck: !failed.includes("typecheck"), wholeTreeLint: plan.lint.kind === "fallback" && !failed.includes("lint") });
  console.log(`\n${describeRun(run)}`);
}

/**
 * Run `plan` in the checkout at `root`. A run that could not even start its stages (a temporary directory that cannot be made, say) checked nothing, so the stamp an earlier pass left is removed
 * before the error goes on.
 * @param root the checkout to check
 * @param plan what to run
 * @param stamp what the run settles the stamp with: the tree it started on, and the base it was run against
 * @returns how each stage ended
 */
async function executeOrUnstamp(root: string, plan: CheckPlan, stamp: CheckedRun): Promise<StagedRun> {
  try {
    return await executePlan(root, plan);
  } catch (cause) {
    settleStamp(root, ["check:changed"], stamp);
    throw cause;
  }
}

/** The tree a pass in the checkout at `root` would be stamped with, or null when git cannot make one: the checks run all the same, and no stamp is left. */
function treeToStamp(root: string): string | null {
  try {
    return treeOfWorkingCopy(root);
  } catch (err) {
    console.error(`check:changed: no stamp will be written, so a ticket worker's push will be refused: ${(err as Error).message}`);
    return null;
  }
}

/**
 * Run lint, typecheck, the changeset check and the tests, the child processes beside the others, every one whatever another does, so a single run reports every failure.
 * The typecheck covers the whole program, because a type error is in the file that uses the changed one.
 * @param root the checkout to check
 * @param plan what to run
 * @returns how each stage ended
 */
export function executePlan(root: string, plan: CheckPlan): Promise<StagedRun> {
  const stages: Stage[] = [
    lintStage(root, plan.lint),
    { kind: "child", name: "typecheck", command: "npm", args: ["run", "--silent", "typecheck"], cwd: root },
    { kind: "inline", name: "changesets", run: (out) => checkChangesets(root, out) },
    { kind: "inline", name: "tests", run: (out) => runTests(root, plan, out) },
  ];
  return runStages(stages);
}

/** The `changesets` stage of the checkout at `root`: each problem goes to the file `out`, and any makes it fail. A change of only a changeset selects no test, so the suite's own test would not run here (HEY-303). */
function checkChangesets(root: string, out: number): number {
  const problems = changesetPackageProblems(root);
  for (const problem of problems) writeSync(out, `${problem}\n`);
  return problems.length === 0 ? 0 : 1;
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
  const run = (files: readonly string[], summaryPath: string | null): number | null => spawnRstest({ root, files, env: { ...suiteEnvironment(process.env, summaryPath), ...spawnLimitEnvironment(process.platform) }, out });
  return runWithReuse({ root, selection: plan.tests, reuse: plan.reuse, run });
}

/** Run rstest in the checkout at `root` on `files` (the whole suite when there are none) with `env`, its output going to the file `out`, and answer its exit status, or null when it was killed. */
function spawnRstest({ root, files, env, out }: { root: string; files: readonly string[]; env: NodeJS.ProcessEnv; out: number }): number | null {
  return spawnSync(join(root, "node_modules", ".bin", "rstest"), ["run", "--config", RSTEST_CONFIG, ...files], { cwd: root, env, stdio: ["inherit", out, out] }).status;
}

/**
 * The environment the suite runs in: the caller's `env` without what `npm run` adds, and with the path rstest is asked to write its report to when `summaryPath` is given.
 * `ATOMAUT_HOST` is passed as it is: the runner lays its own project and watches its files for a write, so a fixture named here would be the only thing watched.
 * @param env the caller's environment
 * @param summaryPath the file rstest writes its report to, or null for none
 */
export function suiteEnvironment(env: NodeJS.ProcessEnv, summaryPath: string | null = null): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !NPM_RUN_ENV_NAME.test(name)));
  return summaryPath === null ? kept : { ...kept, [SUMMARY_REPORT_ENV]: summaryPath };
}

/**
 * What turns the spawn limit on for the suite, as `ci.yml` does: a unit test that starts a program is refused here, before the push, and not by CI a quarter of an hour after it. Only on Linux, where the listed numbers were counted.
 * @param platform the platform the check runs on
 */
export const spawnLimitEnvironment = (platform: NodeJS.Platform): Readonly<Record<string, string>> => (platform === "linux" ? { [SPAWN_LIMIT_ENV]: "1" } : {});

/** The lines that say what the `plan` for the checkout at `root` runs and why. */
export function describePlan(plan: CheckPlan, root: string): string[] {
  const out = [`check:changed against ${plan.base.slice(0, 10)}: ${plural(plan.changed.length, "changed file")}`];
  out.push(...lintLinesOf(plan, root));
  out.push("typecheck: the whole program (tsc --noEmit, incremental in node_modules/.cache/tsc)");
  out.push("changesets: every file in .changeset/ names this package");
  out.push(describeSelection(plan.tests, plan.suite), ...(plan.reuse === undefined ? [] : [describeReuse(plan.reuse)]));
  out.push(...testLinesOf(plan));
  return out;
}

function lintLinesOf(plan: CheckPlan, root: string): string[] {
  if (plan.lint.kind === "fallback") return ["lint: FALLBACK, the whole tree", ...plan.lint.fallbacks.map((fallback) => `  ${fallback.path}: ${fallback.why}`)];
  return [`lint: ${plural(plan.lint.files.length, "changed file")}, cache ${lintCacheDirectory(".", lintCacheKey(root))}`];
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

/** Decide what to run for `changed` (repo-relative) since `base` in the repository at `root`. */
export function planChecks(root: string, base: string, changed: string[]): CheckPlan {
  return planChecksIn(readTree(root), base, changed);
}

/**
 * Decide what to run over a `tree` that has been read for the `changed` paths since `base`. The tree's `newTexts`, when given, stands for what they held afterwards.
 * The tests are every test file that reaches a changed declaration, names a changed file's path, or is itself changed, and the tests that read the changed part of the tree, never tests matched by name.
 * A change the import graph cannot judge falls back to the whole suite and the whole lint, and the output says which path did it.
 * @param tree what the selection reads of the checkout
 * @param base the commit the change is measured from
 * @param changed the changed paths, relative to the repository
 */
export function planChecksIn(tree: Tree, base: string, changed: string[]): CheckPlan {
  const { present, testFiles, sources, importers } = tree;
  const tests = selectTests({ changed, testFiles, importers, sources, declarations: { root: tree.root, oldTexts: textsAt(tree.root, base, changed), newTexts: tree.newTexts } });
  return { base, changed, lint: lintScopeFor(changed, new Set(present), tests), tests, suite: testFiles.length };
}

/**
 * The plan for the change in the checkout at `root` since `base`, with what it may skip: the selected tests that passed in the last finished run of this checkout and that nothing since reaches
 * (`test-reuse.ts`). `options` says whether the run is `fresh`, which skips none.
 */
export function planWithReuse(root: string, base: string, options: { fresh: boolean }): CheckPlan {
  const tree = readTree(root);
  const plan = planChecksIn(tree, base, changedSince(root, base));
  const reuse = planReuse({ selection: plan.tests, tree, record: readRecord(root), hashes: hashFiles(root, tree.present), fresh: options.fresh, env: process.env, node: process.version });
  return { ...plan, reuse };
}

/** What a selection reads of the checkout: the files on disk, the suite among them, and the import graph. */
export interface Tree { root: string; newTexts?: ReadonlyMap<string, string | null>; present: string[]; testFiles: string[]; sources: SourceText[]; importers: ImporterMap }

/** Read the checkout at `root`. `git ls-files` still lists a tracked file deleted in the working tree, and that one is left out: there is nothing to run or lint. */
export function readTree(root: string): Tree {
  const present = lines(git(root, ["ls-files", "--cached", "--others", "--exclude-standard"])).filter((path) => existsSync(join(root, path)));
  const sources = loadSources(root, present.filter((path) => SOURCE_FILE.test(path) && GRAPH_ROOTS.some((dir) => path.startsWith(dir))));
  return { root, present, testFiles: suiteTestFiles(present), sources, importers: buildImporterMap(root, sources) };
}

/** What each of the `changed` modules of the checkout at `root` held at `base`: null for one that was not there. */
export function textsAt(root: string, base: string, changed: readonly string[]): Map<string, string | null> {
  const modules = changed.filter((path) => SOURCE_FILE.test(path));
  if (modules.length === 0) return new Map();
  const there = new Set(lines(git(root, ["ls-tree", "-r", "--name-only", base, "--", ...modules])));
  return new Map(modules.map((path) => [path, there.has(path) ? git(root, ["show", `${base}:${path}`]) : null]));
}

/** The lint scope: those of the `changed` files that are `present`, or the whole tree when a lint input changed or the selected `tests` fell back (a whole-tree lint with a warm cache re-lints only what changed). */
function lintScopeFor(changed: string[], present: ReadonlySet<string>, tests: TestSelection): LintScope {
  const scope = selectLintScope(changed, present);
  return scope.kind === "files" && tests.kind === "fallback" ? { kind: "fallback", fallbacks: tests.fallbacks } : scope;
}

/** Every path of the checkout at `root` changed since `base`: committed, staged and unstaged (a rename counts both sides), plus untracked files. Sorted, once each. */
export function changedSince(root: string, base: string): string[] {
  const tracked = lines(git(root, ["diff", "--name-only", "--no-renames", base]));
  const untracked = lines(git(root, ["ls-files", "--others", "--exclude-standard"]));
  return [...new Set([...tracked, ...untracked])].sort();
}

/** The merge base of `head` in the checkout at `root` with the default branch (`origin/main`, else `main`), or with `base` when the caller names one. */
export function mergeBaseOf(root: string, base?: string, head = "HEAD"): string {
  const candidates = base === undefined ? DEFAULT_BRANCHES : [base];
  for (const candidate of candidates) {
    const result = spawnSync("git", ["merge-base", head, candidate], { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
    if (result.status === 0) return result.stdout.trim();
  }
  throw new Error(`no merge base: none of ${candidates.join(", ")} is a commit here. Pass --base <ref>.`);
}

if (isEntryScript(import.meta.url)) {
  process.exit(await entry(process.argv.slice(2), join(dirname(fileURLToPath(import.meta.url)), "..")));
}
