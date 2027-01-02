/**
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { skipUnlessProgram } from "../../lib/test-runs/needs-program.ts";
import { BODY_CHECKS, bodyEdit, job } from "./ci-one-run-per-push.test.support.ts";
import type { FakeGhOptions, JobState, RunState, StepState, World } from "./ci-one-run-per-push.types.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the step's --jq filters with it");

const REPOSITORY = "a11ign/agent-org";

const HEAD = "2f3f57e1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const MOVED = "9999999999999999999999999999999999999999";

const RUN_ID = 41_399_933_489;

const CLOSES_STEP = "The declared Closes matches what GitHub will actually close, for this repository's own pull requests (agent-org#863)";

const GREEN = ["ui", "typecheck", "lint", "release-dry-run", "suite (2)", "suite (3)", "suite (4)"].map((name) => job(name, "success"));

const suiteOne = (stepName: string) => job("suite (1)", "failure", [{ name: "Install the tool's dependencies", conclusion: "success" }, { name: stepName, conclusion: "failure" }]);

function assertNotRerun(conclusion: string) {
  const result = runRepair({ lists: [[completed(conclusion)]], jobs: [job("changeset / changeset-required", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false, conclusion);
  assert.match(result.out, new RegExp(`concluded ${conclusion}`));
}

/**
 * Runs the step as the runner would (`bash -eo pipefail`), in a directory holding the stand-in `gh`, and reports its exit status, its output and the `gh` calls it made.
 * @param world the answers the stand-in `gh` gives
 * @param environment values that override the step's own environment
 */
function runRepair(world: World, environment: Record<string, string> = {}) {
  const directory = temporaryDirectory("pr-body-edit-");
  const step = present(bodyEdit.jobs.repair.steps, "the repair steps of the PR body edit workflow")[0];
  writeWorld(directory, world);
  writeFakeGh(directory, { failApi: world.failApi === true });
  writeFileSync(join(directory, "script.sh"), present(step.run, "the run script of the repair step"));
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(directory, "script.sh")], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, ...step.env, REPOSITORY, GITHUB_SHA: HEAD, HEAD_REF: "admin/a11-401-x", EVENT_HEAD: HEAD, WAIT_SECONDS: "60", POLL_SECONDS: "0", ...environment },
  });
  const calls = readFileSync(join(directory, "calls"), "utf8").trim().split("\n");
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls, reran: calls.some((call) => call.startsWith("run rerun")), listReads: calls.filter((call) => call.includes("/actions/workflows/ci.yml/runs")).length };
}

/**
 * A stand-in `gh` that answers the three reads the step makes from the world's files, through the `--jq` filter it was given, and logs every call. Any other call exits 99.
 * @param directory the folder the stand-in `gh` is written into
 * @param options the stand-in's settings
 * @param options.failApi whether the reads fail with an HTTP 502
 */
function writeFakeGh(directory: string, { failApi }: FakeGhOptions): void {
  const fake = join(directory, "gh");
  writeFileSync(fake, `#!/bin/bash
echo "$*" >> "${directory}/calls"
[ "${failApi}" = true ] && { echo "gh: HTTP 502" >&2; exit 1; }
filter=""; prev=""; for arg in "$@"; do [ "$prev" = "--jq" ] && filter="$arg"; prev="$arg"; done
nth() { n=$(cat "${directory}/$1.n" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "${directory}/$1.n"; f="${directory}/$1/$n"; [ -f "$f" ] || f="${directory}/$1/$(ls "${directory}/$1" | sort -n | tail -n1)"; echo "$f"; }
case "$*" in
  "api -H Accept: application/vnd.github.raw+json repos/${REPOSITORY}/contents/.github/body-checks.json?ref="*) cat "${BODY_CHECKS}" ;;
  "api repos/${REPOSITORY}/git/ref/heads/"*) jq -r "$filter" "$(nth heads)" ;;
  "api repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha="*) jq -r "$filter" "$(nth lists)" ;;
  "api repos/${REPOSITORY}/actions/runs/${RUN_ID}/jobs"*) cat "${directory}/jobs" ;;
  "run rerun ${RUN_ID} --repo ${REPOSITORY} --failed"|"run rerun ${RUN_ID} --repo ${REPOSITORY}") echo "rerun requested" ;;
  *) echo "unexpected gh call: $*" >&2; exit 99 ;;
esac
`);
  chmodSync(fake, 0o755);
}

/**
 * The world's answers, one file each: the ref's and the run list's in the order they are read (the last repeating), and the run's jobs.
 * @param directory the folder the answers are written into
 * @param world the answers to write
 */
function writeWorld(directory: string, world: World): void {
  mkdirSync(join(directory, "heads"));
  mkdirSync(join(directory, "lists"));
  const heads = world.heads ?? [HEAD];
  const lists = world.lists ?? [[]];
  for (const [at, head] of heads.entries()) writeFileSync(join(directory, "heads", String(at + 1)), `${JSON.stringify({ object: { sha: head } })}\n`);
  for (const [at, runs] of lists.entries()) writeFileSync(join(directory, "lists", String(at + 1)), `${JSON.stringify({ workflow_runs: runs })}\n`);
  writeFileSync(join(directory, "jobs"), `${JSON.stringify({ jobs: world.jobs ?? [] })}\n`);
}

const completed = (conclusion: string, id = RUN_ID, created_at = "2026-11-02T06:26:40Z"): RunState => ({ id, status: "completed", conclusion, created_at });

const running = (): RunState => ({ id: RUN_ID, status: "in_progress", conclusion: null, created_at: "2026-11-02T06:26:40Z" });

test("a ci run that failed in the changeset check is rerun with --failed, once it has completed, after waiting out the run in progress", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[running()], [running()], [completed("failure")]], jobs: [...GREEN, job("changeset / changeset-required", "failure"), job("gate", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.listReads, 3, "the run list is read again until the run has completed");
  assert.equal(result.calls.at(-1), `run rerun ${RUN_ID} --repo ${REPOSITORY} --failed`);
  assert.equal(result.calls.filter((call) => call.startsWith("run rerun")).length, 1);
});

test("a ci run that failed in the Closes check, a step of suite (1), is rerun", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("failure")]], jobs: [...GREEN, suiteOne(CLOSES_STEP), job("changeset / changeset-required", "success")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, true);
});

test("a ci run that failed in a test of suite (1) is not rerun: a body edit cannot change it", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("failure")]], jobs: [...GREEN, suiteOne("The tool's suite under rstest -- this shard's share"), job("changeset / changeset-required", "success")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false);
  assert.match(result.out, /failed, but in no body check/);
});

test("a ci run that failed in the changeset check AND elsewhere is not rerun: --failed would repeat the real failure", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("failure")]], jobs: [...GREEN.filter((j) => j.name !== "lint"), job("lint", "failure"), job("changeset / changeset-required", "failure"), job("gate", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false);
  assert.match(result.out, /1 other job\(s\)/);
});

test("HEY-356: a ci run that failed only in the test-titles check is rerun, since a `Tests-removed:` line in the body turns it green", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("failure")]], jobs: [...GREEN, job("test-titles", "failure"), job("changeset / changeset-required", "success"), job("gate", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, true);
});

test("HEY-356: a ci run that failed in the test-titles check AND in lint is not rerun", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("failure")]], jobs: [...GREEN.filter((j) => j.name !== "lint"), job("lint", "failure"), job("test-titles", "failure")] });
  assert.equal(result.reran, false);
  assert.match(result.out, /1 other job\(s\)/);
});

test("a ci run that failed only in lint is not rerun", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("failure")]], jobs: [...GREEN.filter((j) => j.name !== "lint"), job("lint", "failure"), job("changeset / changeset-required", "success")] });
  assert.equal(result.reran, false);
});

test("a ci run that succeeded or was skipped is not rerun", { skip: NEEDS_JQ }, () => {
  for (const conclusion of ["success", "skipped"]) assertNotRerun(conclusion);
});

const cut = (name: string, steps: StepState[] = []) => job(name, "cancelled", steps);

test("HEY-680: a run the changeset check ended is rerun whole, so the jobs the end cut short run again", { skip: NEEDS_JQ }, () => {
  const jobs = [cut("suite (2)"), cut("lint"), job("changeset / changeset-required", "failure"), job("end-changeset", "failure"), job("gate", "failure")];
  const result = runRepair({ lists: [[completed("cancelled")]], jobs });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.calls.at(-1), `run rerun ${RUN_ID} --repo ${REPOSITORY}`);
  assert.match(result.out, /ended by body checks alone/);
});

test("HEY-680: a run ended by another job is not rerun, with its failure read as a failure or as a failed step of a cancelled job", { skip: NEEDS_JQ }, () => {
  for (const lint of [job("lint", "failure"), cut("lint", [{ name: "npm run lint", conclusion: "failure" }])]) assertEndedByLintNotRerun(lint);
});

/** That a run `lint` ended, with the changeset check red beside it, is not rerun. */
function assertEndedByLintNotRerun(lint: JobState): void {
  const jobs = [lint, job("changeset / changeset-required", "failure"), job("end-lint", "failure"), job("gate", "failure")];
  const result = runRepair({ lists: [[completed("cancelled")]], jobs });
  assert.equal(result.reran, false, lint.conclusion);
  assert.match(result.out, /1 other job\(s\)/);
}

test("HEY-680: a cancelled run with no failed body check is left to the board", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[completed("cancelled")]], jobs: [cut("changeset / changeset-required"), cut("lint"), job("end-lint", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false);
  assert.match(result.out, /in no body check/);
});

test("the newest ci run of the head decides, not an older cancelled one", { skip: NEEDS_JQ }, () => {
  const older = completed("cancelled", 41_399_910_129, "2026-11-02T06:26:26Z");
  const newer = completed("failure", RUN_ID, "2026-11-02T06:26:40Z");
  const result = runRepair({ lists: [[older, newer]], jobs: [job("changeset / changeset-required", "failure")] });
  assert.equal(result.reran, true);
});

test("a branch that has moved on since the edit is not touched: its push has its own ci run, which a rerun of the old head's would cancel", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ heads: [MOVED], lists: [[completed("failure")]], jobs: [job("changeset / changeset-required", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false);
  assert.equal(result.listReads, 0, "the run list is not even read");
});

test("a branch that moves on while the run completes is not rerun either", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ heads: [HEAD, HEAD, MOVED], lists: [[running()], [completed("failure")]], jobs: [job("changeset / changeset-required", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false);
  assert.match(result.out, /moved on to 99999999 while waiting/);
});

test("a run that has not completed when the wait ends gives a warning, ends green, and reruns nothing", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[running()]] }, { WAIT_SECONDS: "0" });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false);
  assert.match(result.out, /::warning::pr-body-edit: the ci run of 2f3f57e1 \(41399933489, in_progress\) had not completed after 0s/);
});

test("a head with no ci run yet is waited for in the same bounded way", { skip: NEEDS_JQ }, () => {
  const result = runRepair({ lists: [[], [], [completed("failure")]], jobs: [job("changeset / changeset-required", "failure")] });
  assert.equal(result.reran, true);
  assert.equal(result.listReads, 3);
  const never = runRepair({ lists: [[]] }, { WAIT_SECONDS: "0" });
  assert.equal(never.status, 0, never.out);
  assert.match(never.out, /::warning::/);
  assert.equal(never.reran, false);
});

test("a failed API read fails the step: it is never read as no run, or as nothing failed", () => {
  const result = runRepair({ failApi: true });
  assert.notEqual(result.status, 0);
  assert.equal(result.reran, false);
});
