/** A git download that stops moving ends by itself in every workflow that checks out, instead of holding its job to the time limit (#2818's `suite (4)`, 2026-12-25). */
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
