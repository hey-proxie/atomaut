/** A git download that stops moving ends by itself in every workflow that checks out, instead of holding its job to the time limit (#2818's `suite (4)`, 2026-12-25), and a job that holds a merge tries its checkout again (#2827's). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import yaml from "yaml";

const WORKFLOWS = new URL("../../.github/workflows/", import.meta.url);
/** The longest a download may stand still: checkout tries three times, and the shortest job that checks out has 5 minutes. */
const LONGEST_STALL_SECONDS = 60;
const SETTINGS = ["GIT_HTTP_LOW_SPEED_LIMIT", "GIT_HTTP_LOW_SPEED_TIME"] as const;

type Settings = Readonly<{ env?: Record<string, unknown> }>;
type Workflow = Settings & Readonly<{ jobs: Record<string, Settings & Readonly<{ steps?: readonly Settings[] }>> }>;

/** Each workflow that downloads with git, by its file name. */
const downloading = readdirSync(WORKFLOWS)
  .map((name) => ({ name, text: readFileSync(new URL(name, WORKFLOWS), "utf8") }))
  .filter(({ text }) => /actions\/checkout|git clone|git fetch/.test(text))
  .map(({ name, text }) => ({ name, workflow: yaml.parse(text) as Workflow }));

/** Whether a workflow with these settings in its `env` ends a stopped download in time. Git ignores the time where no limit is set, so both must be there. */
function givesUpAStall({ env }: Workflow): boolean {
  const [limit, seconds] = SETTINGS.map((setting) => Number(env?.[setting]));
  return limit > 0 && seconds > 0 && seconds <= LONGEST_STALL_SECONDS;
}

test("every workflow that downloads with git gives up a download that has stopped", () => {
  assert.ok(downloading.length >= 10, "this must not pass by finding no workflow");
  const waiting = downloading.filter(({ workflow }) => !givesUpAStall(workflow)).map(({ name }) => name);
  assert.deepEqual(waiting, [], `these wait on a stopped download: set both ${SETTINGS.join(" and ")}, at most ${LONGEST_STALL_SECONDS} seconds`);
});

test("no job or step sets another limit", () => {
  for (const { name, workflow } of downloading) {
    const inside = Object.values(workflow.jobs).flatMap((job) => [job, ...(job.steps ?? [])]);
    for (const setting of SETTINGS) assert.ok(inside.every(({ env }) => env?.[setting] === undefined), `${name} sets ${setting} for the whole workflow only`);
  }
});

type Step = Readonly<{ id?: string; uses?: string; if?: string; with?: unknown; "timeout-minutes"?: number; "continue-on-error"?: boolean }>;

const isCheckout = ({ uses }: Step): boolean => uses?.startsWith("actions/checkout@") ?? false;

/** Asserts that the job `name` checks out with its first `steps` that do so, and has nothing between the two tries. */
function assertTriesAgain(name: string, steps: readonly Step[]): void {
  const at = steps.findIndex(isCheckout);
  assert.ok(triesAgain(steps[at], steps[at + 1]), `${name}: the checkout has a limit of one minute, and a second try right after it`);
  assert.equal(steps.filter(isCheckout).length, 2, `${name}: one checkout and its second try`);
}

/** Whether `first` gives up in time without failing its job, and `second`, the step after it, then checks out the same. */
function triesAgain(first: Step, second: Step | undefined): boolean {
  assert.deepEqual([second?.uses, second?.with], [first.uses, first.with], "the second try checks out what the first one would have");
  return first["timeout-minutes"] === 1 && first["continue-on-error"] === true && first.id === "checkout" && second?.if === "steps.checkout.outcome == 'failure'";
}

test("every checkout of `ci`, whose jobs hold a merge, ends after a minute and is tried once more", () => {
  const { jobs } = yaml.parse(readFileSync(new URL("ci.yml", WORKFLOWS), "utf8")) as { jobs: Record<string, { steps?: readonly Step[] }> };
  const checkingOut = Object.entries(jobs).filter(([, { steps = [] }]) => steps.some(isCheckout));
  assert.ok(checkingOut.length >= 7, "this must not pass by finding no job");
  for (const [name, { steps = [] }] of checkingOut) assertTriesAgain(name, steps);
});
