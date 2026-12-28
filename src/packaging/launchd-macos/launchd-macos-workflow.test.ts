/**
 * HEY-21: `launchd-macos.yml` RUNS ON A MAC ONLY WHERE THAT IS CHEAP: on request, nightly, and on a pull request that changes what it checks. It is not part of `ci.yml`'s `gate`.
 *
 * macOS minutes cost about ten times Linux's (A11-260, A11-261), so the workflow's triggers are the contract: a `push` or an unfiltered `pull_request` would put every change on a Mac. Each assertion
 * below has a control that shows it can fail, as `changeset-sweep-workflow.test.ts` does for its workflow.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import type { JobRunner, WorkflowStep, WorkflowTriggers } from "./launchd-macos-workflow.test.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(`${ROOT}${path}`, "utf8");

const CHECK = ".github/scripts/launchd-macos-check.ts";
const WORKFLOW = ".github/workflows/launchd-macos.yml";

const workflow = parse(read(WORKFLOW));
const ci = parse(read(".github/workflows/ci.yml"));
const job = workflow.jobs.launchd;

/** The `on:` keys of `parsed`, a parsed workflow, sorted. */
const triggersOf = (parsed: WorkflowTriggers) => Object.keys(parsed.on).toSorted((a, b) => (a < b ? -1 : Number(a > b)));
/** Whether the `runs-on` of `candidate`, a job, names a macOS runner. */
const isMacRunner = (candidate: JobRunner) => String(candidate["runs-on"]).startsWith('macos-');
/** Every path in `paths` that is not in the repository. A path that ends in `/**` names a folder. */
const missingPaths = (paths: readonly string[]) => paths.filter((path) => !existsSync(`${ROOT}${path.replace(/\/\*\*$/, "")}`));

test("HEY-21: the workflow is named launchd-macos, as the After-merge check reads its history, and has the one job", () => {
  assert.equal(workflow.name, "launchd-macos");
  assert.deepEqual(Object.keys(workflow.jobs), ["launchd"]);
});

test("HEY-21: the workflow runs on manual dispatch, nightly and on pull requests, and on no push", () => {
  assert.deepEqual(triggersOf(workflow), ["pull_request", "schedule", "workflow_dispatch"]);
  assert.equal(workflow.on.schedule.length, 1);
  assert.match(workflow.on.schedule[0].cron, /^\d+ \d+ \* \* \*$/, "one run a day");
  assert.doesNotMatch(workflow.on.schedule[0].cron, /^0 /, "off the hour");
  assert.equal("merge_group" in workflow.on, false);
  assert.ok(triggersOf({ on: { push: null, ...workflow.on } }).includes("push"), "control: a workflow with a push key is seen to have one");
});

test("HEY-21: a pull request starts it only when it changes the launchd service code, the check script or the workflow", () => {
  const paths: string[] = workflow.on.pull_request.paths;
  for (const path of ["src/install/service.ts", CHECK, WORKFLOW]) assert.ok(paths.includes(path), `${path} is a trigger`);
  assert.equal("paths-ignore" in workflow.on.pull_request, false);
  assert.deepEqual(missingPaths(paths), [], "every path the filter names exists, so a typo cannot turn the filter into one that never matches");
  assert.deepEqual(missingPaths([...paths, "src/install/service-typo.ts"]), ["src/install/service-typo.ts"], "control: a typo is seen as missing");
  assert.deepEqual(workflow.on.pull_request.types, ["opened", "synchronize", "reopened", "ready_for_review"]);
});

test("HEY-21: the job runs on a macOS runner, skips a draft pull request, and stops after 15 minutes", () => {
  assert.ok(isMacRunner(job), String(job["runs-on"]));
  assert.equal(isMacRunner({ "runs-on": "ubuntu-latest" }), false, "control: a Linux runner is not seen as a Mac");
  assert.equal(job.if, "github.event_name != 'pull_request' || !github.event.pull_request.draft");
  assert.equal(job["timeout-minutes"], 15);
});

test("HEY-21: a push to a pull request replaces its run, and no other run is cancelled", () => {
  assert.match(workflow.concurrency.group, /github\.event\.pull_request\.number/);
  assert.equal(workflow.concurrency["cancel-in-progress"], "${{ github.event_name == 'pull_request' }}");
});

test("HEY-21: the job's last step runs the check script, with a checkout and node before it, and holds only a read token", () => {
  const steps: WorkflowStep[] = job.steps;
  assert.equal(steps.at(-1)?.run, `node ${CHECK}`);
  assert.match(steps[0]?.uses ?? "", /^actions\/checkout@/);
  assert.equal(steps[0]?.with?.["persist-credentials"], false);
  const setupNode = steps.findIndex((step) => step.uses?.startsWith("actions/setup-node@"));
  assert.ok(setupNode > 0 && setupNode < steps.length - 1, "node is set up after the checkout and before the check");
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.ok(existsSync(`${ROOT}${CHECK}`));
});

test("HEY-21: the workflow is not part of ci.yml's gate, and ci.yml has no macOS job", () => {
  const needs: string[] = ci.jobs.gate.needs;
  assert.ok(!needs.includes("launchd") && !needs.includes("launchd-macos"), `gate needs ${needs.join(", ")}`);
  assert.ok(needs.includes("suite"), "control: gate's needs is read");
  assert.deepEqual(Object.entries<JobRunner>(ci.jobs).filter(([, candidate]) => isMacRunner(candidate)).map(([name]) => name), []);
  assert.equal(Object.keys(ci.jobs).includes("launchd"), false, "the job is not a job of ci.yml");
});
