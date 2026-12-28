import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CiJob, CiRun, WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ciRun, ENDED, macJob, MINUTE, ranTests } from "../unacquired-jobs/fixture.ts";
import { loadUnacquired } from "../unacquired-jobs/store.ts";
import { scheduledFixRequests } from "./fix-request.ts";
import { loadScheduledRuns, scheduledRunsPath } from "./state.ts";
import { syncScheduledRuns } from "./sweep.ts";

const REPOSITORY = "hey-proxie/atomaut";
const WORKFLOW = ".github/workflows/mac.yml";

const listed = (runId: number, createdAt: number, conclusion: string | null = "failure"): WorkflowRunBrief =>
  ({ workflow: WORKFLOW, name: "mac", runId, url: `https://github.com/${REPOSITORY}/actions/runs/${runId}`, event: "schedule", conclusion, createdAt });

const address = (runId: number): string => `https://github.com/${REPOSITORY}/actions/runs/${runId}`;
const jobOf = (runId: number, over: Partial<CiJob> = {}): CiJob => macJob(REPOSITORY, { detailsUrl: `${address(runId)}/job/1`, ...over });
const reasons = (board: ReturnType<typeof boardOver>): string[] => loadSignals(board.dir).map(({ reason }) => reason);

/** Run `runId` of `board` at nine attempts, an hour apart: eight reruns, then out of tries. */
async function exhaust(board: ReturnType<typeof boardOver>, runId = 11): Promise<void> {
  const tryAt = async (attempt: number): Promise<void> => {
    board.seed(runId, attempt);
    await board.pass(61);
  };
  for (const attempt of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await tryAt(attempt);
}

/** A board whose scheduled workflow's newest run is one whose Mac job no runner took. */
function boardOver() {
  const host = createFakeCodeHost();
  const declare = (text: string): void => { host.readRepoPath = async (repository, path) => ({ kind: "file", repository, path, ref: null, sha: "a", size: text.length, text }); };
  declare("on:\n  schedule:\n    - cron: '0 * * * *'\n");
  const directory = temporaryDirectory("unacquired-scheduled-");
  const clock = { ms: ENDED };
  const context = { codeHost: host, settings: { stateDir: directory }, now: () => clock.ms } as unknown as PoolContext;
  const seed = (runId: number, attempt = 1, jobs: readonly CiJob[] = [jobOf(runId)], over: Partial<CiRun> = {}): void => {
    host.ciRuns.runs.set(`${REPOSITORY}#${runId}`, ciRun(jobs, { attempt, ...over }));
  };
  const list = (runs: readonly WorkflowRunBrief[]): void => { host.workflowRuns.runs.set(REPOSITORY, runs); };
  const pass = async (minutes: number): Promise<void> => {
    clock.ms += minutes * MINUTE;
    await syncScheduledRuns(context, { repositories: async () => [REPOSITORY] });
  };
  const requests = () => scheduledFixRequests(loadScheduledRuns(scheduledRunsPath(directory))).length;
  const signals = () => loadSignals(directory).map(({ kind }) => kind);
  seed(11);
  list([listed(11, ENDED - 30 * MINUTE)]);
  return { host, dir: directory, declare, seed, list, pass, requests, signals };
}

test("HEY-394: the newest scheduled run is run again on the passes between listings, and no fix ticket is asked for while it waits", async () => {
  const board = boardOver();
  await board.pass(0);
  assert.deepEqual([board.signals(), board.requests()], [[], 0]);
  await board.pass(2);
  await board.pass(2);
  assert.equal(board.host.checksAndClaims.reruns.length, 0);
  await board.pass(2);
  assert.equal(board.host.checksAndClaims.reruns.length, 1);
});

test("HEY-394: an older scheduled run is not run again once a newer one is listed", async () => {
  const board = boardOver();
  await board.pass(0);
  board.seed(12, 1, [ranTests(REPOSITORY)]);
  board.list([listed(12, ENDED), listed(11, ENDED - 30 * MINUTE)]);
  await board.pass(10);
  await board.pass(60);
  assert.equal(board.host.checksAndClaims.reruns.length, 0);
  assert.deepEqual(loadUnacquired(board.dir), {});
  assert.deepEqual(board.signals(), ["scheduled-run-failed"]);
});

test("HEY-556: a scheduled run out of tries is watched, not asked of a person, and no fix ticket is asked for it", async () => {
  const board = boardOver();
  await exhaust(board);
  await board.pass(61);
  await board.pass(61);
  assert.equal(board.host.checksAndClaims.reruns.length, 8);
  assert.deepEqual([board.signals(), board.requests()], [["scheduled-run-no-machine"], 0]);
  const [{ reason, act, since }] = loadSignals(board.dir);
  assert.equal(reason, `${REPOSITORY} ${WORKFLOW}: GitHub gave no Mac for demo (macos) in 8 tries, the last at 04:00Z; its next scheduled run that gets its machine settles this (${address(11)})`);
  assert.deepEqual([act, since], ["nothing to do: the board waits for the next scheduled run", ENDED]);
});

/** A board whose run 11 is a miss, then lists run 12 before it with `conclusion`, read as the jobs `jobs`. */
async function afterMiss(conclusion: string | null, jobs: readonly CiJob[] | null, over: Partial<CiRun> = {}) {
  const board = boardOver();
  await exhaust(board);
  if (jobs !== null) board.seed(12, 1, jobs, over);
  board.list([listed(12, ENDED, conclusion), listed(11, ENDED - 30 * MINUTE)]);
  await board.pass(10);
  return board;
}

const ran = (runId: number, over: Partial<CiJob> = {}): CiJob => jobOf(runId, { conclusion: "failure", notAcquired: false, ...over });

test("HEY-556: the next run that passes settles the miss", async () => {
  const board = await afterMiss("success", [ran(12, { conclusion: "success" })], { conclusion: "success" });
  assert.deepEqual([board.signals(), board.requests(), loadUnacquired(board.dir)], [[], 0, {}]);
});

test("HEY-556: the next run that fails with the missed job having run settles the miss and is a red workflow", async () => {
  const board = await afterMiss("failure", [ran(12)]);
  assert.deepEqual([board.signals(), board.requests()], [["scheduled-run-failed"], 1]);
  assert.match(reasons(board)[0], /runs\/12\)$/);
});

test("HEY-556: the next run that times out, the missed job too, settles the miss", async () => {
  const board = await afterMiss("timed_out", [jobOf(12, { conclusion: "timed_out", notAcquired: undefined })], { conclusion: "timed_out" });
  assert.deepEqual([board.signals(), loadUnacquired(board.dir)], [["scheduled-run-failed"], {}]);
});

test("HEY-556: the next run that misses at first and gets its machine on a rerun settles the miss", async () => {
  const board = await afterMiss("failure", [jobOf(12)]);
  assert.deepEqual(board.signals(), ["scheduled-run-no-machine"]);
  await board.pass(10);
  board.seed(12, 2, [ran(12, { conclusion: "success" })], { conclusion: "success" });
  board.list([listed(12, ENDED, "success"), listed(11, ENDED - 30 * MINUTE)]);
  await board.pass(10);
  assert.deepEqual([board.signals(), loadUnacquired(board.dir)], [[], {}]);
});

test("HEY-556: two scheduled runs in a row with no machine need a person, in one item that names both, and a third names the two newest", async () => {
  const board = await afterMiss("failure", [jobOf(12)]);
  assert.deepEqual(board.signals(), ["scheduled-run-no-machine"], "the second run is still being tried");
  await exhaust(board, 12);
  assert.deepEqual([board.signals(), board.requests()], [["needs-you"], 0]);
  const sentence = "GitHub gave no Mac for demo (macos) in 8 tries, the last at 04:00Z";
  assert.equal(reasons(board)[0], `${REPOSITORY} ${WORKFLOW}: two scheduled runs in a row got no machine from GitHub: ${address(11)}: ${sentence}; ${address(12)}: ${sentence}`);
  assert.equal(loadSignals(board.dir)[0].act, `"Re-run failed jobs" on ${address(12)}, or give the job another runner; a scheduled run that gets its machine clears this`);
  board.seed(13);
  board.list([listed(13, ENDED + 1), listed(12, ENDED), listed(11, ENDED - 30 * MINUTE)]);
  await board.pass(10);
  assert.deepEqual(board.signals(), ["needs-you"], "a third run that is being tried settles nothing");
  await exhaust(board, 13);
  await board.pass(10);
  assert.ok(reasons(board)[0].includes(address(12)) && reasons(board)[0].includes(address(13)) && !reasons(board)[0].includes(address(11)));
  assert.deepEqual(Object.keys(loadUnacquired(board.dir)), [`${REPOSITORY}#12`, `${REPOSITORY}#13`]);
});

const UNSETTLING: readonly Readonly<{ name: string; conclusion: string | null; jobs: readonly CiJob[] | null; red: boolean }>[] = [
  { name: "cancelled", conclusion: "cancelled", jobs: [ran(12, { conclusion: "cancelled" })], red: false },
  { name: "skipped", conclusion: "skipped", jobs: [ran(12, { conclusion: "skipped" })], red: false },
  { name: "still going", conclusion: null, jobs: null, red: false },
  { name: "unreadable", conclusion: "failure", jobs: null, red: true },
  { name: "unacquired beside a real failure", conclusion: "failure", jobs: [jobOf(12), ranTests(REPOSITORY)], red: true },
  { name: "failed without the missed job", conclusion: "failure", jobs: [ranTests(REPOSITORY)], red: true },
];

for (const { name, conclusion, jobs, red } of UNSETTLING) {
  test(`HEY-556: a newer run that is ${name} leaves the miss watched, and the miss is no red workflow`, async () => {
    const board = await afterMiss(conclusion, jobs);
    assert.deepEqual(board.signals().toSorted(compareCodeUnits), red ? ["scheduled-run-failed", "scheduled-run-no-machine"] : ["scheduled-run-no-machine"]);
    const failed = reasons(board).filter((reason) => reason.includes("has been red"));
    assert.ok(failed.every((reason) => reason.endsWith("runs/12)")), "the miss itself starts no red spell");
  });
}

test("HEY-556: a cancelled run between a miss and a run that passes leaves the item until the pass", async () => {
  const board = await afterMiss("cancelled", [ran(12, { conclusion: "cancelled" })]);
  assert.deepEqual(board.signals(), ["scheduled-run-no-machine"]);
  board.list([listed(13, ENDED + 1, "success"), listed(12, ENDED, "cancelled"), listed(11, ENDED - 30 * MINUTE)]);
  await board.pass(10);
  assert.deepEqual(board.signals(), []);
});

test("HEY-556: a run between a miss and the newest that got its machine settles the miss, so the two are not in a row", async () => {
  const listing = [listed(13, ENDED + 1), listed(12, ENDED), listed(11, ENDED - 30 * MINUTE)];
  for (const between of ["success", "failure"]) {
    const board = boardOver();
    await exhaust(board);
    board.seed(12, 1, [ran(12)]);
    board.seed(13);
    board.list([listing[0], listed(12, ENDED, between), listing[2]]);
    await board.pass(10);
    await exhaust(board, 13);
    assert.ok(!board.signals().includes("needs-you"), between);
    assert.deepEqual(Object.keys(loadUnacquired(board.dir)), [`${REPOSITORY}#13`], between);
    assert.equal(board.host.checksAndClaims.reruns.length, 16, `the run between is never rerun (${between})`);
  }
});

test("HEY-556: of two misses, the older one that is listed as passed is forgotten by itself, and the newer is watched", async () => {
  const board = await afterMiss("failure", [jobOf(12)]);
  await exhaust(board, 12);
  board.list([listed(12, ENDED), listed(11, ENDED - 30 * MINUTE, "success")]);
  await board.pass(10);
  assert.deepEqual([board.signals(), Object.keys(loadUnacquired(board.dir))], [["scheduled-run-no-machine"], [`${REPOSITORY}#12`]]);
});

test("HEY-556: a miss outlives a listing that no longer holds its workflow", async () => {
  const board = boardOver();
  await exhaust(board);
  board.list([]);
  await board.pass(10);
  await board.pass(10);
  assert.deepEqual(board.signals(), ["scheduled-run-no-machine"]);
});

test("HEY-556: two workflows with one miss each are two watched items", async () => {
  const board = boardOver();
  await exhaust(board);
  board.seed(21);
  board.list([{ ...listed(21, ENDED), workflow: ".github/workflows/nightly.yml" }, listed(11, ENDED - 30 * MINUTE)]);
  await exhaust(board, 21);
  assert.deepEqual(board.signals(), ["scheduled-run-no-machine", "scheduled-run-no-machine"]);
});

test("HEY-556: two misses of a workflow that is no longer scheduled are forgotten", async () => {
  const board = await afterMiss("failure", [jobOf(12)]);
  await exhaust(board, 12);
  board.declare("on: push\n");
  await board.pass(61);
  assert.deepEqual([board.signals(), loadUnacquired(board.dir)], [[], {}]);
});

test("HEY-394: a newer scheduled run that is still going does not turn the waiting one into a red workflow", async () => {
  const board = boardOver();
  await board.pass(0);
  board.list([listed(12, ENDED, null), listed(11, ENDED - 30 * MINUTE)]);
  await board.pass(10);
  assert.deepEqual([board.signals(), board.requests()], [[], 0]);
  assert.equal(Object.keys(loadUnacquired(board.dir)).length, 1);
});

test("HEY-394: what waits for a workflow that is no longer scheduled is forgotten, and so is the item of one out of tries", async () => {
  const board = boardOver();
  await exhaust(board);
  board.declare("on: push\n");
  await board.pass(61);
  assert.deepEqual([board.signals(), loadUnacquired(board.dir)], [[], {}]);
});
