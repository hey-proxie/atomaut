// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads .github/workflows/ci.yml and pr-body-edit.yml; the repair step runs against a stand-in `gh` first on PATH that answers from files, so nothing here reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { skipUnlessProgram } from "./lib/needs-program.ts";
import { BODY_CHECKS_PATH, parseBodyChecks } from "./ticket-mode/body-checks/list.ts";
import type { BodyCheck } from "./ticket-mode/body-checks/list.types.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the step's --jq filters with it");

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BODY_CHECKS = `${REPO}${BODY_CHECKS_PATH}`;
const ciText = readFileSync(`${REPO}.github/workflows/ci.yml`, "utf8");
const bodyEditText = readFileSync(`${REPO}.github/workflows/pr-body-edit.yml`, "utf8");

type Step = { name?: string; run?: string; env?: Record<string, string>; shell?: string };
type Job = { if?: string; name?: string; needs?: string[] | string; permissions?: Record<string, string>; steps?: Step[]; "timeout-minutes"?: number };
type Workflow = {
  on: Record<string, { types?: string[] } | null>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean | string };
  jobs: Record<string, Job>;
};
const ci = parse(ciText) as Workflow;
/**
 * The repair a body edit needs: a `no-release:` line it adds must still turn the `changeset` job green, so this workflow makes the rerun without a second `ci` run.
 */
const bodyEdit = parse(bodyEditText) as Workflow;

/**
 * Why a pull request's push and its body edit could start two `ci` runs; null when they cannot.
 * @param workflow the parsed `ci.yml`
 */
function secondRunGap(workflow: Workflow): string | null {
  const types = workflow.on.pull_request?.types;
  if (types === undefined) return "ci.yml has no pull_request types, so every event of a pull request starts a run";
  if (types.includes("edited")) return "`edited` starts a `ci` run, so a body edit after a push is a second run in the same group";
  return null;
}

/**
 * Why a rerun of `ci` would read a body that a body edit has since changed; null when no step reads the event's body.
 * @param text the text of `ci.yml`
 */
function staleBodyGap(text: string): string | null {
  const stale = expressionsOf(text).find((expression) => expression.includes("pull_request.body"));
  return stale === undefined ? null : `\`${stale}\` is the body as it was when the run began; a rerun replays it, so a body edit would not reach the check`;
}

/**
 * Every `${{ }}` expression of the file's code (a comment is not code), which is where a run would read the event's payload.
 * @param text the text of a workflow file
 */
function expressionsOf(text: string): string[] {
  const code = text.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  return [...code.matchAll(/\$\{\{([^}]*)\}\}/g)].map((match) => match[1]!.trim());
}

/** The pins of `changeset-required.yml` that read the body from the event, which a rerun replays. */
const STALE_BODY_PINS = ["08fcafc094e6b45c993f7754f0dcfd259c96be93"];

/**
 * Why the `changeset` job would read a stale body on a rerun; null when its pin is a full SHA that is not a known stale one.
 * @param workflow the parsed `ci.yml`
 */
function changesetPinGap(workflow: Workflow): string | null {
  const uses = (workflow.jobs.changeset as unknown as { uses?: string }).uses ?? "";
  const pin = /^hey-proxie\/toolchain\/\.github\/workflows\/changeset-required\.yml@([0-9a-f]{40})$/.exec(uses)?.[1];
  if (pin === undefined) return `the changeset job does not use the shared workflow by a full SHA: ${uses}`;
  return STALE_BODY_PINS.includes(pin) ? `the changeset job is pinned to ${pin}, which reads the body from the event` : null;
}

test("one push is one `ci` run: ci.yml's pull_request types do not carry `edited`", () => {
  assert.equal(secondRunGap(ci), null);
  assert.deepEqual(ci.on.pull_request?.types, ["opened", "synchronize", "reopened", "ready_for_review"]);
});

test("the second-run check sees the trigger that started it", () => {
  assert.match(secondRunGap({ ...ci, on: { ...ci.on, pull_request: { types: ["opened", "synchronize", "reopened", "edited", "ready_for_review"] } } }) ?? "", /`edited` starts a `ci` run/);
  assert.match(secondRunGap({ ...ci, on: { ...ci.on, pull_request: {} } }) ?? "", /no pull_request types/);
});

test("the merge condition and the push's own supersession stay: merge_group, push, and the per-pull-request group", () => {
  assert.ok("merge_group" in ci.on, "merge_group is the merge condition for main");
  assert.ok("push" in ci.on);
  assert.match(String(ci.concurrency?.group), /pull-request-\{0\}/);
  assert.match(String(ci.concurrency?.["cancel-in-progress"]), /github\.event_name == 'pull_request'/);
});

test("no step of ci.yml reads the event's pull request body, so a rerun reads the live one", () => {
  assert.equal(staleBodyGap(ciText), null);
  assert.match(staleBodyGap("env:\n  PR_BODY: ${{ github.event.pull_request.body }}\n") ?? "", /replays it/);
  assert.equal(staleBodyGap("# PR_BODY: ${{ github.event.pull_request.body }}\n"), null, "a comment is not a read");
});

test("the Closes check fetches the body from the API, and fails the step when that fails", () => {
  const suite = ci.jobs.suite!;
  const step = suite.steps!.find((candidate) => candidate.name?.startsWith("The declared Closes matches"))!;
  assert.match(step.run!, /PR_BODY="\$\(gh api "repos\/\$REPOSITORY\/pulls\/\$NUMBER" --jq/);
  assert.ok(step.run!.indexOf("PR_BODY=") < step.run!.indexOf("export PR_BODY"), "assigned on its own line, so `bash -e` sees a failed read");
  assert.equal(step.env?.PR_BODY, undefined, "the body is not given by `env:` from the payload");
});

test("the changeset job is pinned to a toolchain commit that reads the body live", () => {
  assert.equal(changesetPinGap(ci), null);
  const stale = ciText.replace(/changeset-required\.yml@[0-9a-f]{40}/, `changeset-required.yml@${STALE_BODY_PINS[0]}`);
  assert.match(changesetPinGap(parse(stale) as Workflow) ?? "", /reads the body from the event/);
});


test("pr-body-edit runs on a body edit alone, and starts no suite", () => {
  assert.deepEqual(Object.keys(bodyEdit.on), ["pull_request"]);
  assert.deepEqual(bodyEdit.on.pull_request?.types, ["edited"]);
  assert.deepEqual(Object.keys(bodyEdit.jobs), ["repair"]);
  const text = bodyEditText.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  assert.doesNotMatch(text, /npm (ci|install|test)|rstest|pnpm|actions\/checkout/, "it installs and runs nothing of the repository");
});

test("pr-body-edit acts only when the body changed, and not for a bot or a fork, whose token cannot rerun", () => {
  const condition = bodyEdit.jobs.repair!.if!;
  assert.match(condition, /github\.event\.changes\.body != null/);
  assert.match(condition, /github\.actor != 'dependabot\[bot\]'/);
  assert.match(condition, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
});

test("pr-body-edit holds `actions: write` and `contents: read` and nothing else", () => {
  assert.deepEqual(bodyEdit.permissions, { contents: "read" });
  assert.deepEqual(bodyEdit.jobs.repair!.permissions, { actions: "write", contents: "read" });
});

test("pr-body-edit has its own group per pull request that a newer edit cancels, and no job a merge can wait for", () => {
  assert.equal(bodyEdit.concurrency?.group, "pr-body-edit-${{ github.event.pull_request.number }}-${{ github.event.changes.body != null && 'body' || 'other' }}", "a title edit or a retarget has a group of its own, so it cannot cancel a waiting repair");
  assert.equal(bodyEdit.concurrency?.["cancel-in-progress"], true);
  assert.notEqual(bodyEdit.concurrency?.group, ci.concurrency?.group, "its group is not ci's, so it never cancels or is cancelled by a ci run");
  for (const [id, job] of Object.entries(bodyEdit.jobs)) assert.notEqual(job.name ?? id, "gate", `job ${id} must not be named gate`);
  assert.ok((bodyEdit.jobs.repair!["timeout-minutes"] ?? 0) > 30, "the job outlasts its 30 minute wait");
  assert.equal(bodyEdit.jobs.repair!.steps![0]!.env!.WAIT_SECONDS, "1800", "the wait is 30 minutes");
});

test("pr-body-edit's body and branch reach the script through env, never interpolated into it", () => {
  const step = bodyEdit.jobs.repair!.steps![0]!;
  assert.doesNotMatch(step.run!, /\$\{\{/);
  assert.equal(step.env!.HEAD_REF, "${{ github.event.pull_request.head.ref }}");
  assert.equal(step.shell, "bash", "`bash` is `bash -eo pipefail`, so an API failure fails the step");
});


test("HEY-369: the body checks are listed in one file, which the repair step reads at its own commit and names none of", () => {
  const script = bodyEdit.jobs.repair!.steps![0]!.run!;
  const code = script.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  assert.match(code, /contents\/\.github\/body-checks\.json\?ref=\$GITHUB_SHA/);
  const list = parseBodyChecks(readFileSync(BODY_CHECKS, "utf8"));
  assert.ok(list !== null, "the board's parser accepts the file");
  const names = [...list.checks.flatMap(({ job, step }) => [job, ...(step === undefined ? [] : [step])]), ...list.follows];
  assert.deepEqual(names.filter((name) => code.includes(name)), [], "a name written into the script is a second copy");
});

test("HEY-369: each listed body check names a job of ci.yml, and each step a step of that job", () => {
  const list = parseBodyChecks(readFileSync(BODY_CHECKS, "utf8"))!;
  for (const check of list.checks) assertInCi(check);
  for (const id of list.follows) assert.ok(ci.jobs[id] !== undefined, `${id} is a job of ci.yml`);
});

/** That `ci.yml` has the `job` of a listed check, and its `step`. */
function assertInCi({ job, step }: BodyCheck): void {
  const id = job.split(" / ")[0]!.replace(/ \(\d+\)$/, "");
  assert.ok(ci.jobs[id] !== undefined, `${job} is a job of ci.yml`);
  if (step !== undefined) assert.ok(ci.jobs[id]!.steps!.some(({ name }) => name?.startsWith(step)), `${job} has a step starting "${step}"`);
}

const REPOSITORY = "a11ign/agent-org";
const HEAD = "2f3f57e1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const MOVED = "9999999999999999999999999999999999999999";
const RUN_ID = 41399933489;

type RunState = { id: number; status: string; conclusion: string | null; created_at: string };
type JobState = { name: string; conclusion: string; steps?: { name: string; conclusion: string }[] };

const CLOSES_STEP = "The declared Closes matches what GitHub will actually close, for this repository's own pull requests (agent-org#863)";
const job = (name: string, conclusion: string, steps: { name: string; conclusion: string }[] = []): JobState => ({ name, conclusion, steps });
const GREEN = ["ui", "typecheck", "lint", "release-dry-run", "suite (2)", "suite (3)", "suite (4)"].map((name) => job(name, "success"));
const suiteOne = (stepName: string) => job("suite (1)", "failure", [{ name: "Install the tool's dependencies", conclusion: "success" }, { name: stepName, conclusion: "failure" }]);

type World = {
  /** The ref's answers in order, the last repeating; the first is read before the wait and the last just before a rerun. */
  heads?: string[];
  /** The run list's answers in order, the last repeating. */
  lists?: RunState[][];
  jobs?: JobState[];
  failApi?: boolean;
};

function assertNotRerun(conclusion: string) {
  const result = runRepair({ lists: [[completed(conclusion)]], jobs: [job("changeset / changeset-required", "failure")] });
  assert.equal(result.status, 0, result.out);
  assert.equal(result.reran, false, conclusion);
  assert.match(result.out, new RegExp(`concluded ${conclusion}`));
}

/**
 * Runs the step as the runner would (`bash -eo pipefail`), in a directory holding the stand-in `gh`, and reports its exit status, its output and the `gh` calls it made.
 * @param world the answers the stand-in `gh` gives
 * @param env values that override the step's own environment
 */
function runRepair(world: World, env: Record<string, string> = {}) {
  const dir = tmpDir("pr-body-edit-");
  const step = bodyEdit.jobs.repair!.steps![0]!;
  writeWorld(dir, world);
  writeFakeGh(dir, { failApi: world.failApi === true });
  writeFileSync(join(dir, "script.sh"), step.run!);
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(dir, "script.sh")], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...step.env, REPOSITORY, GITHUB_SHA: HEAD, HEAD_REF: "admin/a11-401-x", EVENT_HEAD: HEAD, WAIT_SECONDS: "60", POLL_SECONDS: "0", ...env },
  });
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls, reran: calls.some((call) => call.startsWith("run rerun")), listReads: calls.filter((call) => call.includes("/actions/workflows/ci.yml/runs")).length };
}

/**
 * A stand-in `gh` that answers the three reads the step makes from the world's files, through the `--jq` filter it was given, and logs every call. Any other call exits 99.
 * @param dir the folder the stand-in `gh` is written into
 * @param options the stand-in's settings
 * @param options.failApi whether the reads fail with an HTTP 502
 */
function writeFakeGh(dir: string, { failApi }: { failApi: boolean }): void {
  const fake = join(dir, "gh");
  writeFileSync(fake, `#!/bin/bash
echo "$*" >> "${dir}/calls"
[ "${failApi}" = true ] && { echo "gh: HTTP 502" >&2; exit 1; }
filter=""; prev=""; for arg in "$@"; do [ "$prev" = "--jq" ] && filter="$arg"; prev="$arg"; done
nth() { n=$(cat "${dir}/$1.n" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "${dir}/$1.n"; f="${dir}/$1/$n"; [ -f "$f" ] || f="${dir}/$1/$(ls "${dir}/$1" | sort -n | tail -n1)"; echo "$f"; }
case "$*" in
  "api -H Accept: application/vnd.github.raw+json repos/${REPOSITORY}/contents/.github/body-checks.json?ref="*) cat "${BODY_CHECKS}" ;;
  "api repos/${REPOSITORY}/git/ref/heads/"*) jq -r "$filter" "$(nth heads)" ;;
  "api repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha="*) jq -r "$filter" "$(nth lists)" ;;
  "api repos/${REPOSITORY}/actions/runs/${RUN_ID}/jobs"*) cat "${dir}/jobs" ;;
  "run rerun ${RUN_ID} --repo ${REPOSITORY} --failed") echo "rerun requested" ;;
  *) echo "unexpected gh call: $*" >&2; exit 99 ;;
esac
`);
  chmodSync(fake, 0o755);
}

/**
 * The world's answers, one file each: the ref's and the run list's in the order they are read (the last repeating), and the run's jobs.
 * @param dir the folder the answers are written into
 * @param world the answers to write
 */
function writeWorld(dir: string, world: World): void {
  mkdirSync(join(dir, "heads"));
  mkdirSync(join(dir, "lists"));
  (world.heads ?? [HEAD]).forEach((head, at) => writeFileSync(join(dir, "heads", String(at + 1)), `${JSON.stringify({ object: { sha: head } })}\n`));
  (world.lists ?? [[]]).forEach((runs, at) => writeFileSync(join(dir, "lists", String(at + 1)), `${JSON.stringify({ workflow_runs: runs })}\n`));
  writeFileSync(join(dir, "jobs"), `${JSON.stringify({ jobs: world.jobs ?? [] })}\n`);
}

const completed = (conclusion: string, id = RUN_ID, created_at = "2026-11-02T06:26:40Z"): RunState => ({ id, status: "completed", conclusion, created_at });
const running = (id = RUN_ID): RunState => ({ id, status: "in_progress", conclusion: null, created_at: "2026-11-02T06:26:40Z" });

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

test("a ci run that succeeded, was cancelled or was skipped is not rerun: a cancelled run is the board's", { skip: NEEDS_JQ }, () => {
  for (const conclusion of ["success", "cancelled", "skipped", "timed_out"]) assertNotRerun(conclusion);
});

test("the newest ci run of the head decides, not an older cancelled one", { skip: NEEDS_JQ }, () => {
  const older = completed("cancelled", 41399910129, "2026-11-02T06:26:26Z");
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
