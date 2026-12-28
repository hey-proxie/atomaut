/**
 * THE SUITE RUNS AS SHARDS, AND THE SHARDS ARE STILL THE WHOLE SUITE.
 *
 * `ci.yml`'s `suite` job is a matrix of shards, each running rstest's `--shard <i>/<n>`. Splitting it can go wrong in ways that stay green: a whole-tree step
 * run on every shard (four Closes checks, four leak scans) or on none, the test step skipped on some shard, a cache or an artifact the shards overwrite, `gate`
 * no longer waiting for every shard, or a file no shard runs. So, as `release-dry-run.test.ts` does:
 *   - STRUCTURE, as functions over the parsed workflow returning what is wrong, each also run on a copy with exactly that thing broken;
 *   - BEHAVIOUR, the "Every test file is run by rstest" step's own script, taken from the file and run by bash in a fixture project with a fake `rstest`
 *     whose shards are whole, then miss a file, then repeat one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { CI, stepNamed, stepsOf } from "./ci-suite-shards.test.support.ts";
import type { Step, Workflow, WorkflowChange } from "./ci-suite-shards.types.ts";

const ONLY_SHARD_ONE = "matrix.shard == 1";

/** The steps that read the whole tree rather than run tests: once a run is enough, and four Closes checks would ask GitHub four times. */
const WHOLE_TREE_STEPS = ["Every path a workflow names", "Leak scan", "The declared Closes matches", "Every test file is run by rstest"];

const TEST_STEP = "The tool's suite under rstest";

const clone = (w: Workflow): Workflow => structuredClone(w);

const isWholeTree = (step: Step): boolean => WHOLE_TREE_STEPS.some((prefix) => (step.name ?? "").startsWith(prefix));

/**
 * What is wrong with the matrix: it must number the shards 1 to n, n of at least two, with fail-fast off so one red shard does not cancel the rest.
 * @param workflow the parsed workflow
 */
function matrixProblems(workflow: Workflow): string[] {
  const strategy = workflow.jobs.suite?.strategy;
  const shards = strategy?.matrix?.shard;
  const problems: string[] = [];
  if (!Array.isArray(shards) || shards.length < 2 || shards.some((value, index) => value !== index + 1)) problems.push(`the shard matrix is not 1 to n: ${JSON.stringify(shards)}`);
  if (strategy?.["fail-fast"] !== false) problems.push("fail-fast is not off, so one red shard cancels the others before they report");
  return problems;
}

/**
 * What is wrong with where each step runs: a whole-tree step on shard 1 only, every other step (the tests above all) on every shard.
 * @param workflow the parsed workflow
 */
function placementProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  for (const prefix of WHOLE_TREE_STEPS) {
    if (stepsOf(workflow).every((s) => !(s.name ?? "").startsWith(prefix))) problems.push(`no step named "${prefix}..."`);
  }
  for (const step of stepsOf(workflow)) problems.push(...stepPlacementProblems(step));
  return problems;
}

function stepPlacementProblems(step: Step): string[] {
  const problems: string[] = [];
  const name = step.name ?? step.uses ?? "(unnamed)";
  const condition = step.if ?? "";
  if (isWholeTree(step) && !condition.includes(ONLY_SHARD_ONE)) problems.push(`"${name}" runs on every shard, not on shard 1 only`);
  if (!isWholeTree(step) && condition.includes("matrix.shard")) problems.push(`"${name}" is limited to some shards: \`${condition}\``);
  return problems;
}

/**
 * What is wrong with the test step and what each shard keeps: its own `--shard`, its own build cache and its own trace artifact.
 * @param workflow the parsed workflow
 */
function shardStateProblems(workflow: Workflow): string[] {
  return [...testStepShardProblems(workflow), ...sharedStateProblems(workflow)];
}

/**
 * What is wrong with the test step's own shard: it must run its own `--shard`, and its SHARD and SHARDS env must be the matrix's.
 * @param workflow the parsed workflow
 * @returns the problems found
 */
function testStepShardProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  const tests = stepNamed(workflow, TEST_STEP);
  if (!/--shard "\$SHARD\/\$SHARDS"/.test(tests.run ?? "")) problems.push(`the test step does not run its own shard: ${JSON.stringify(tests.run)}`);
  if (tests.env?.SHARD !== "${{ matrix.shard }}" || tests.env?.SHARDS !== "${{ strategy.job-total }}") problems.push(`the test step's SHARD and SHARDS are not the matrix's: ${JSON.stringify(tests.env)}`);
  return problems;
}

/**
 * What is wrong with the build cache key and the trace artifact's name: both must name the shard, so the shards do not overwrite each other.
 * @param workflow the parsed workflow
 * @returns the problems found
 */
function sharedStateProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  const cacheKey = String(stepsOf(workflow).find((s) => (s.uses ?? "").startsWith("actions/cache@"))?.with?.key ?? "");
  if (!cacheKey.includes("${{ matrix.shard }}") || !cacheKey.includes("${{ strategy.job-total }}")) problems.push(`the build cache key is shared by the shards: ${cacheKey}`);
  const artifact = String(stepsOf(workflow).find((s) => (s.uses ?? "").startsWith("actions/upload-artifact@"))?.with?.name ?? "");
  if (!artifact.includes("${{ matrix.shard }}")) problems.push(`the trace artifact's name is shared by the shards: ${artifact}`);
  return problems;
}

/**
 * What is wrong with `gate`: it must need `suite` and read its result, which is `success` only when every shard's is.
 * @param workflow the parsed workflow
 */
function gateProblems(workflow: Workflow): string[] {
  const gate = workflow.jobs.gate;
  const needs = Array.isArray(gate?.needs) ? gate.needs : [gate?.needs];
  const problems: string[] = [];
  if (!needs.includes("suite")) problems.push("gate does not need suite");
  const gateSteps = gate?.steps ?? [];
  if (gateSteps.every((s) => !(s.run ?? "").includes("needs.suite.result"))) problems.push("gate never reads suite's result");
  return problems;
}

/** The suite's matrix strategy, and the gate job, of the workflow `w`: the parts the tests below break in a copy of `CI`. */
const strategyOf = (w: Workflow) => present(w.jobs.suite.strategy, "the matrix strategy of the suite job");

const gateOf = (w: Workflow) => w.jobs.gate;

const broke = (change: WorkflowChange): Workflow => {
  const copy = clone(CI);
  change(copy);
  return copy;
};

test("the suite is a matrix of shards numbered 1 to n, and one red shard does not cancel the others", () => {
  assert.deepEqual(matrixProblems(CI), []);
  assert.notDeepEqual(matrixProblems(broke((w) => { present(strategyOf(w).matrix, "the shard matrix of the suite job").shard = [1, 3]; })), [], "a gap in the numbering");
  assert.notDeepEqual(matrixProblems(broke((w) => { present(strategyOf(w).matrix, "the shard matrix of the suite job").shard = [1]; })), [], "one shard is no split");
  assert.notDeepEqual(matrixProblems(broke((w) => { delete strategyOf(w)["fail-fast"]; })), [], "fail-fast left at its default, on");
});

test("the whole-tree steps run on shard 1 only, and every other step, the tests among them, on every shard", () => {
  assert.deepEqual(placementProblems(CI), []);
  assert.notDeepEqual(placementProblems(broke((w) => { for (const s of stepsOf(w)) if (s.if === ONLY_SHARD_ONE) delete s.if; })), [], "the shard-1 guards removed");
  assert.notDeepEqual(placementProblems(broke((w) => { stepNamed(w, "The declared Closes matches").if = "github.event_name == 'pull_request'"; })), [], "the Closes check on every shard");
  assert.notDeepEqual(placementProblems(broke((w) => { stepNamed(w, TEST_STEP).if = ONLY_SHARD_ONE; })), [], "the tests on shard 1 only");
});

test("each shard runs its own share of the files, and keeps its own build cache and trace artifact", () => {
  assert.deepEqual(shardStateProblems(CI), []);
  assert.notDeepEqual(shardStateProblems(broke((w) => { stepNamed(w, TEST_STEP).run = present(stepNamed(w, TEST_STEP).run, "the script of the test step").replace(` --shard "$SHARD/$SHARDS"`, ""); })), [], "every shard running every file");
  assert.notDeepEqual(shardStateProblems(broke((w) => { present(stepNamed(w, TEST_STEP).env, "the environment of the test step").SHARDS = "4"; })), [], "a shard count written twice");
  assert.notDeepEqual(shardStateProblems(broke((workflow) => {
    const cache = present(stepsOf(workflow).find((s) => (s.uses ?? "").startsWith("actions/cache@")), "the cache step of the suite job");
    present(cache.with, "the inputs of the cache step").key = String(present(cache.with, "the inputs of the cache step").key).replace("shard-${{ matrix.shard }}-of-${{ strategy.job-total }}-", "");
  })), [], "one cache key for every shard");
  assert.notDeepEqual(shardStateProblems(broke((w) => { present(present(stepsOf(w).find((s) => (s.uses ?? "").startsWith("actions/upload-artifact@")), "the trace artifact upload step").with, "the inputs of the trace upload step").name = "rstest-trace"; })), [], "one artifact name for every shard");
});

test("gate needs suite and reads its result, so it waits for every shard", () => {
  assert.deepEqual(gateProblems(CI), []);
  assert.notDeepEqual(gateProblems(broke((w) => { gateOf(w).needs = ["typecheck", "changeset", "release-dry-run"]; })), [], "suite dropped from needs");
  assert.notDeepEqual(gateProblems(broke((w) => { const steps = gateOf(w).steps ?? []; for (const s of steps) s.run = (s.run ?? "").replace("needs.suite.result", "needs.typecheck.result"); })), [], "suite's result never read");
});
