// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake in memory, and the state is a temporary directory; nothing is spawned and no network is reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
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

/** Run 11 of `board` at nine attempts, an hour apart: eight reruns, then out of tries. */
async function exhaust(board: ReturnType<typeof boardOver>): Promise<void> {
  const tryAt = async (attempt: number): Promise<void> => {
    board.seed(11, attempt);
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
  const seed = (runId: number, attempt = 1, jobs = [macJob(REPOSITORY, { detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/${runId}/job/1` })]): void => {
    host.ciRuns.runs.set(`${REPOSITORY}#${runId}`, ciRun(jobs, { attempt }));
  };
  const list = (runs: readonly WorkflowRunBrief[]): void => { host.workflowRuns.runs.set(REPOSITORY, runs); };
  const pass = async (minutes: number): Promise<void> => {
    clock.ms += minutes * MINUTE;
    await syncScheduledRuns(context, { repositories: async () => [REPOSITORY], say: () => undefined });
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

test("HEY-394: after the eighth try a scheduled run is listed under needs you once", async () => {
  const board = boardOver();
  await exhaust(board);
  await board.pass(61);
  await board.pass(61);
  assert.equal(board.host.checksAndClaims.reruns.length, 8);
  assert.deepEqual([board.signals(), board.requests()], [["needs-you"], 0]);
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
