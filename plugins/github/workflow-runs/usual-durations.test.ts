import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { readUsualDurations } from "./usual-durations.ts";

const JOB = "https://github.com/hey-proxie/atomaut/actions/runs/51093527407/job/157769522727";
const API = "repos/hey-proxie/atomaut/actions";

const job = (name: string, minutes: number, conclusion = "success") => ({ name, conclusion, started_at: "2026-12-22T15:00:00Z", completed_at: `2026-12-22T15:0${minutes}:00Z` });

/** Run `id` as the list gives it, having taken `minutes` as a whole. */
const run = (id: number, minutes = 10) => ({ id, created_at: "2026-12-22T15:00:00Z", updated_at: new Date(Date.parse("2026-12-22T15:00:00Z") + minutes * 60_000).toISOString() });
const LIST = `${API}/workflows/11/runs?status=success&per_page=100`;

/** What GitHub answers about the job `ui` of workflow 11 and its two newest successful runs, by path; `over` changes an answer. */
const answers = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  [`${API}/jobs/157769522727`]: { name: "ui", run_id: 51_093_527_407 },
  [`${API}/runs/51093527407`]: { workflow_id: 11 },
  [LIST]: { workflow_runs: [run(2), run(1)] },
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

test("HEY-278: the durations are those of the job of the same name in the newest successful runs of the same workflow", async () => {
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
  Reflect.deleteProperty(partly, `${API}/runs/1/jobs?per_page=100`);
  assert.equal(await readUsualDurations(JOB, over(partly)), null, "one run whose jobs are refused");
  const unnamed = answers({ [`${API}/runs/51093527407`]: {} });
  assert.equal(await readUsualDurations(JOB, over(unnamed)), null, "a run that names no workflow");
  assert.equal(await readUsualDurations(JOB, async () => "not json"), null);
});

/** A world of `runs`, each with one `ui` job: the run at each place took `jobMinutes` of that place, or the last of them. */
const worldOf = (runs: ReturnType<typeof run>[], jobMinutes: readonly number[]) =>
  answers({ [LIST]: { workflow_runs: runs }, ...Object.fromEntries(runs.map(({ id }, at) => [`${API}/runs/${id}/jobs?per_page=100`, { jobs: [job("ui", jobMinutes[at] ?? present(jobMinutes.at(-1), "the last job minutes"))] }])) });
const jobReads = (calls: string[]): string[] => calls.filter((call) => call.endsWith("/jobs?per_page=100"));

test("HEY-548: a full run older than the newest 20 is found, and reading stops once no run left is longer than the longest job", async () => {
  const calls: string[] = [];
  const runs = Array.from({ length: 40 }, (_, at) => run(at + 1, at === 30 ? 9 : 1));
  const jobMinutes = Array.from(runs, (_, at) => (at === 30 ? 9 : 1));
  const durations = await readUsualDurations(JOB, over(worldOf(runs, jobMinutes), calls));
  assert.equal(Math.max(...present(durations, "the durations read")), 9 * 60_000);
  assert.equal(jobReads(calls).length, 5, "the long run first, then only as many as make five durations");
});

test("HEY-548: a run longer than the longest job found is read though five durations are in, and one no longer than it ends the reading", async () => {
  const calls: string[] = [];
  const runs = [...[1, 2, 3, 4, 5, 6].map((id) => run(id, 8)), run(7, 3)];
  await readUsualDurations(JOB, over(worldOf(runs, [3]), calls));
  assert.equal(jobReads(calls).length, 6, "six runs could hold a longer job than 3 minutes; the seventh could not");
});

test("HEY-548: the longest job is found in the 26th run, behind 25 runs that were longer as a whole and held short jobs", async () => {
  const runs = Array.from({ length: 26 }, (_, at) => run(at + 1, at === 25 ? 8 : 9));
  const jobMinutes = Array.from(runs, (_, at) => (at === 25 ? 7 : 1));
  const durations = await readUsualDurations(JOB, over(worldOf(runs, jobMinutes)));
  assert.equal(Math.max(...present(durations, "the durations read")), 7 * 60_000);
});

test("HEY-548: while no job is as long as the next run was, every listed run is read", async () => {
  const calls: string[] = [];
  const runs = Array.from({ length: 100 }, (_, at) => run(at + 1, 9));
  await readUsualDurations(JOB, over(worldOf(runs, [1]), calls));
  assert.equal(jobReads(calls).length, 100);
});

test("HEY-548: a run attempted twice is timed from its first attempt, so a job kept from that attempt is not missed", async () => {
  const rerun = { ...run(9, 10), run_attempt: 2, run_started_at: "2026-12-22T15:09:00Z" };
  const runs = [...[1, 2, 3, 4, 5].map((id) => run(id, 8)), rerun];
  const durations = await readUsualDurations(JOB, over(worldOf(runs, [3, 3, 3, 3, 3, 9])));
  assert.equal(Math.max(...present(durations, "the durations read")), 9 * 60_000);
});

test("HEY-548: a listed run that does not say how long it took is an answer of another shape", async () => {
  const untimed = answers({ [LIST]: { workflow_runs: [{ id: 2 }] } });
  assert.equal(await readUsualDurations(JOB, over(untimed)), null);
});
