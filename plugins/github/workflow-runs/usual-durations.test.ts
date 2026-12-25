// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a recorded stand-in; nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { readUsualDurations } from "./usual-durations.ts";

const JOB = "https://github.com/hey-proxie/atomaut/actions/runs/51093527407/job/157769522727";
const API = "repos/hey-proxie/atomaut/actions";

const job = (name: string, minutes: number, conclusion = "success") => ({ name, conclusion, started_at: "2026-12-22T15:00:00Z", completed_at: `2026-12-22T15:0${minutes}:00Z` });

/** What GitHub answers about the job `ui` of workflow 11 and its two newest successful runs, by path; `over` changes an answer. */
const answers = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  [`${API}/jobs/157769522727`]: { name: "ui", run_id: 51093527407 },
  [`${API}/runs/51093527407`]: { workflow_id: 11 },
  [`${API}/workflows/11/runs?status=success&per_page=20`]: { workflow_runs: [{ id: 2 }, { id: 1 }] },
  [`${API}/runs/2/jobs?per_page=100`]: { jobs: [job("lint", 1), job("ui", 4)] },
  [`${API}/runs/1/jobs?per_page=100`]: { jobs: [job("ui", 3)] },
  ...over,
});

/** `gh` over `world`, which adds each path asked for to `calls`: a path it does not hold is refused. */
const over = (world: Record<string, unknown>, calls: string[] = []) => async (arguments_: string[]): Promise<string> => {
  calls.push(arguments_[1]);
  if (!Object.hasOwn(world, arguments_[1])) throw new Error("HTTP 404");
  return JSON.stringify(world[arguments_[1]]);
};

test("HEY-278: the durations are those of the job of the same name in the newest successful runs of the same workflow, newest first", async () => {
  const calls: string[] = [];
  const durations = await readUsualDurations(JOB, over(answers(), calls));
  assert.deepEqual(durations, [240_000, 180_000]);
  assert.equal(calls.length, 5, "the job, its run, the list, and the jobs of each run listed");
});

test("HEY-278: a run in which the job was skipped or did not run gives no duration, and none at all is an answer, not null", async () => {
  const skipped = answers({ [`${API}/runs/2/jobs?per_page=100`]: { jobs: [job("ui", 0, "skipped")] }, [`${API}/runs/1/jobs?per_page=100`]: { jobs: [job("lint", 1)] } });
  assert.deepEqual(await readUsualDurations(JOB, over(skipped)), []);
});

test("HEY-278: an address that names no job, a refused read and an answer of another shape are null: could not ask", async () => {
  assert.equal(await readUsualDurations("https://ci.example/job/1", async () => assert.fail("no call is made for no job")), null);
  const partly = answers();
  delete partly[`${API}/runs/1/jobs?per_page=100`];
  assert.equal(await readUsualDurations(JOB, over(partly)), null, "one run whose jobs are refused");
  const unnamed = answers({ [`${API}/runs/51093527407`]: {} });
  assert.equal(await readUsualDurations(JOB, over(unnamed)), null, "a run that names no workflow");
  assert.equal(await readUsualDurations(JOB, async () => "not json"), null);
});
