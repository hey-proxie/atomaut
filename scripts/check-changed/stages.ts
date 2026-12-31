/**
 * The stages of a plan: lint, typecheck, the changeset check, the leak scan, the typed lint and the tests.
 */

import { spawnSync } from "node:child_process";
import { statSync,writeSync } from "node:fs";
import { join } from "node:path";

import { scanFiles } from "../../.github/scripts/leak-scan.ts";
import { changesetPackageProblems } from "../../src/lib/versions/changeset-packages.ts";
import { SPAWN_LIMIT_ENV } from "../../src/test-host/test-spawn-count-preload.ts";
import { eslintArguments, eslintEntryOf,LINT_TARGETS, lintCacheKey, removeStaleLintCaches } from "../lint/lint-cache.ts";
import { typedLintStage } from "../lint/typed-lint.ts";
import type { LintScope } from "../rstest/index.types.ts";
import type { CheckPlan } from "./check-plan.types.ts";
import { runStages } from "./check-stages.ts";
import type { Stage,StagedRun } from "./check-stages.types.ts";
import type { RstestSpawn, Waits } from "./stages.types.ts";
import { runWithReuse, SUMMARY_REPORT_ENV } from "./test-reuse.ts";
import { workerArguments } from "./test-workers.ts";

const RSTEST_CONFIG = "scripts/rstest/rstest.config.ts";

/** The variables `npm run` adds to a script's environment, since CI runs rstest outside npm, and the mark of an rstest worker: the toolchain writes no report for a run made inside one, and this run is held to its report. */
const OUTER_RUN_ENV_NAME = /^(npm_|INIT_CWD$|RSTEST_WORKER_ID$)/;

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
 * The stages of `plan`, in the order their output is printed. The typecheck starts once a lint that is a program has ended (HEY-633), a typed lint with a file once both have, and the tests once both have, after the
 * typed lint: `tsc`, ESLint and rstest's own process, bundling the test files, each take gigabytes, and a worker's command is stopped for two of them together (HEY-416). The changeset check and the leak scan are small, and run beside the lint. The typecheck covers the whole program, because a type error is in the file that uses the changed one.
 * @param root the checkout to check
 * @param plan what to run
 * @returns the stages
 */
export function stagesOf(root: string, plan: CheckPlan): Stage[] {
  const lint = lintStage(root, plan.lint);
  const { linted, checked } = waitsAfter(lint);
  return [
    lint,
    { kind: "child", name: "typecheck", command: "npm", args: ["run", "--silent", "typecheck"], cwd: root, after: linted },
    { kind: "inline", name: "changesets", run: (out) => checkChangesets(root, out) },
    { kind: "inline", name: "leaks", run: (out) => checkLeaks(root, plan.changed, out) },
    typedLintStage({ root, changed: plan.changed, after: checked }),
    { kind: "inline", name: "tests", after: checked, run: (out) => runTests(root, plan, out) },
  ];
}

/** What the stages that follow `lint` wait for: the typecheck for `linted`, which is the lint when it is a program, and the typed lint and the tests for `checked`, which is the typecheck too. */
function waitsAfter(lint: Stage): Waits {
  const linted = lint.kind === "child" ? ["lint"] : [];
  return { linted, checked: ["typecheck", ...linted] };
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
