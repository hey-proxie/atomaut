import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

import { present } from "../../lib/present.ts";
import { parseBodyChecks } from "../../ticket-mode/body-checks/list.ts";
import type { BodyCheck } from "../../ticket-mode/body-checks/list.types.ts";
import { BODY_CHECKS, bodyEdit, bodyEditText, REPO } from "./ci-one-run-per-push.test.support.ts";
import type { Workflow } from "./ci-one-run-per-push.types.ts";

const ciText = readFileSync(`${REPO}.github/workflows/ci.yml`, "utf8");

const ci = parse(ciText) as Workflow;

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
  return code.matchAll(/\$\{\{([^}]*)\}\}/g).map((match) => match[1].trim()).toArray();
}

/** The pins of `changeset-required.yml` that read the body from the event, which a rerun replays. */
const STALE_BODY_PINS = ["08fcafc094e6b45c993f7754f0dcfd259c96be93"];

/**
 * Why the `changeset` job would read a stale body on a rerun; null when its pin is a full SHA that is not a known stale one.
 * @param workflow the parsed `ci.yml`
 */
function changesetPinGap(workflow: Workflow): string | null {
  const uses = workflow.jobs.changeset.uses ?? "";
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
  const suite = ci.jobs.suite;
  const step = present(present(suite.steps, "the steps of the suite job").find((candidate) => candidate.name?.startsWith("The declared Closes matches")), "the Closes check step of the suite");
  assert.match(present(step.run, "the script of the Closes check step"), /PR_BODY="\$\(gh api "repos\/\$REPOSITORY\/pulls\/\$NUMBER" --jq/);
  assert.ok(present(step.run, "the script of the Closes check step").indexOf("PR_BODY=") < present(step.run, "the script of the Closes check step").indexOf("export PR_BODY"), "assigned on its own line, so `bash -e` sees a failed read");
  assert.equal(step.env?.PR_BODY, undefined, "the body is not given by `env:` from the payload");
});

test("the changeset job is pinned to a toolchain commit that reads the body live", () => {
  assert.equal(changesetPinGap(ci), null);
  const stale = ciText.replace(/changeset-required\.yml@[0-9a-f]{40}/, () => `changeset-required.yml@${STALE_BODY_PINS[0]}`);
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
  const condition = present(bodyEdit.jobs.repair.if, "the condition of the pr-body-edit repair job");
  assert.match(condition, /github\.event\.changes\.body != null/);
  assert.match(condition, /github\.actor != 'dependabot\[bot\]'/);
  assert.match(condition, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
});

test("pr-body-edit holds `actions: write` and `contents: read` and nothing else", () => {
  assert.deepEqual(bodyEdit.permissions, { contents: "read" });
  assert.deepEqual(bodyEdit.jobs.repair.permissions, { actions: "write", contents: "read" });
});

test("pr-body-edit has its own group per pull request that a newer edit cancels, and no job a merge can wait for", () => {
  assert.equal(bodyEdit.concurrency?.group, "pr-body-edit-${{ github.event.pull_request.number }}-${{ github.event.changes.body != null && 'body' || 'other' }}", "a title edit or a retarget has a group of its own, so it cannot cancel a waiting repair");
  assert.equal(bodyEdit.concurrency?.["cancel-in-progress"], true);
  assert.notEqual(bodyEdit.concurrency?.group, ci.concurrency?.group, "its group is not ci's, so it never cancels or is cancelled by a ci run");
  for (const [id, job] of Object.entries(bodyEdit.jobs)) assert.notEqual(job.name ?? id, "gate", `job ${id} must not be named gate`);
  assert.ok((bodyEdit.jobs.repair["timeout-minutes"] ?? 0) > 30, "the job outlasts its 30 minute wait");
  assert.equal(present(present(bodyEdit.jobs.repair.steps, "the steps of the pr-body-edit repair job")[0].env, "the environment of the pr-body-edit repair step").WAIT_SECONDS, "1800", "the wait is 30 minutes");
});

test("pr-body-edit's body and branch reach the script through env, never interpolated into it", () => {
  const step = present(bodyEdit.jobs.repair.steps, "the steps of the pr-body-edit repair job")[0];
  assert.doesNotMatch(present(step.run, "the script of the Closes check step"), /\$\{\{/);
  assert.equal(present(step.env, "the environment of the pr-body-edit repair step").HEAD_REF, "${{ github.event.pull_request.head.ref }}");
  assert.equal(step.shell, "bash", "`bash` is `bash -eo pipefail`, so an API failure fails the step");
});

test("HEY-369: the body checks are listed in one file, which the repair step reads at its own commit and names none of", () => {
  const script = present(present(bodyEdit.jobs.repair.steps, "the steps of the pr-body-edit repair job")[0].run, "the script of the pr-body-edit repair step");
  const code = script.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  assert.match(code, /contents\/\.github\/body-checks\.json\?ref=\$GITHUB_SHA/);
  const list = parseBodyChecks(readFileSync(BODY_CHECKS, "utf8"));
  assert.ok(list !== null, "the board's parser accepts the file");
  const names = [...list.checks.flatMap(({ job, step }) => [job, ...(step === undefined ? [] : [step])]), ...list.follows];
  assert.deepEqual(names.filter((name) => code.includes(name)), [], "a name written into the script is a second copy");
});

test("HEY-369: each listed body check names a job of ci.yml, and each step a step of that job", () => {
  const list = present(parseBodyChecks(readFileSync(BODY_CHECKS, "utf8")), "the body check list read from the file");
  for (const check of list.checks) assertInCi(check);
  for (const id of list.follows) assert.ok(ci.jobs[id] !== undefined, `${id} is a job of ci.yml`);
});

/** That `ci.yml` has the `job` of a listed check, and its `step`. */
function assertInCi({ job, step }: BodyCheck): void {
  const id = job.split(" / ", 1)[0].replace(/ \(\d+\)$/, "");
  assert.ok(ci.jobs[id] !== undefined, `${job} is a job of ci.yml`);
  if (step !== undefined) assert.ok(present(ci.jobs[id].steps, "the steps of the ci job a check names").some(({ name }) => name?.startsWith(step)), `${job} has a step starting "${step}"`);
}
