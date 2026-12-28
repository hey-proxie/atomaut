import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as settle } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { board } from "../pull-routes/pull-review-route-fixture.ts";
import { lookAtWaiting } from "../scheduled-runs/unacquired.ts";
import type { FeedbackOver, JobsOfRepository } from "./board.types.ts";
import { ciRun, ENDED, gateJob, HEAD, jobAddress, macJob, MINUTE, ranTests, redFeedback, RUN_ID } from "./fixture.ts";
import { loadUnacquired } from "./store.ts";

/** The run of `made` at nine attempts, an hour apart: eight reruns, then out of tries. */
async function exhaust(made: Awaited<ReturnType<typeof redBoard>>): Promise<void> {
  const tryAt = async (attempt: number): Promise<void> => {
    made.host.ciRuns.runs.set(`${made.repo}#${RUN_ID}`, ciRun([macJob(made.repo), gateJob(made.repo)], { attempt }));
    made.later(61 * MINUTE);
    await made.pool.watchFeedback();
  };
  for (const attempt of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await tryAt(attempt);
}

/** The board whose finished run NBF-1 holds pull request 11, red behind a Mac job no runner took, at a clock a test moves: the run holds `jobs`, and `over` is laid on the pull request's feedback. */
async function redBoard(jobs: JobsOfRepository = (repository) => [macJob(repository), gateJob(repository)], over: FeedbackOver = () => ({})) {
  const clock = { now: ENDED };
  const run = await board({ now: () => clock.now });
  const { repo, url, host, fixture } = run;
  run.pull.head = HEAD;
  run.pull.feedback = { ...redFeedback(repo), ...over(repo) };
  const ciJobs = present(jobs(repo), "the CI jobs of the repository");
  host.ciRuns.runs.set(`${repo}#${RUN_ID}`, ciRun(ciJobs));
  fixture.store.set({ ...fixture.store.get(), paused: true });
  const later = (ms: number): void => { clock.now += ms; };
  const entry = () => fixture.store.get().entries[0];
  const items = () => attentionItems({ asks: [], queue: { entries: fixture.store.get().entries, paused: false, max: 3 } as never, health: null, signals: loadSignals(fixture.settings.stateDir) }, clock.now);
  return { ...run, clock, later, url, entry, items, settings: fixture.settings, store: fixture.store, stateDir: fixture.settings.stateDir };
}

test("HEY-394: a cancelled Mac job with a red gate starts no round, lists no pull-red, and is neither green nor ready", async () => {
  const made = await redBoard();
  await made.pool.watchFeedback();
  const head = made.entry().pullHeads?.[made.url];
  assert.equal(made.entry().phase, "finished");
  assert.deepEqual([head?.red, head?.pending], [[], ["demo (macos)", "gate"]]);
  assert.deepEqual(made.items().filter(({ kind }) => kind === "pull-red"), []);
  assert.equal(made.host.checksAndClaims.reruns.length, 0);
  made.clock.now = ENDED + 5 * MINUTE;
  await made.pool.watchFeedback();
  assert.equal(made.host.checksAndClaims.reruns.length, 1);
});

test("HEY-394: with a real failure beside it the round names the real failure and not the Mac job", async () => {
  const made = await redBoard(
    (repository) => [macJob(repository), gateJob(repository), ranTests(repository)],
    (repository) => ({ failing: ["tests"], failures: [{ name: "tests", detailsUrl: jobAddress(repository, 3) }, { name: "demo (macos)", detailsUrl: jobAddress(repository, 1) }] }),
  );
  made.host.checksAndClaims.logs.set(jobAddress(made.repo, 3), "FAIL  src/a.test.ts > a test");
  made.host.checksAndClaims.runsInProgress = true;
  await made.pool.watchFeedback();
  await made.pool.watchFeedback();
  const said = JSON.stringify(made.entry());
  assert.match(said, /tests/);
  assert.doesNotMatch(said, /demo \(macos\)/);
  await settle(100);
});

test("HEY-394: after the eighth try a run's pull request is listed under needs you once, also after more looks and a restart", async () => {
  const made = await redBoard();
  await exhaust(made);
  const pool = made.restartBoard();
  await pool.watchFeedback();
  await pool.watchFeedback();
  assert.equal(made.host.checksAndClaims.reruns.length, 8);
  assert.equal(loadUnacquired(made.stateDir)[`${made.repo}#${RUN_ID}`]?.view?.state, "spent");
  assert.deepEqual(made.items().map(({ kind, lane }) => [kind, lane]), [["needs-you", "needs-you"]]);
});

test("HEY-556: the needs-you item of a pull request's run is gone at the next refresh once the run's newest attempt passed", async () => {
  const made = await redBoard();
  await exhaust(made);
  assert.deepEqual(made.items().map(({ kind }) => kind), ["needs-you"]);
  const passed = [macJob(made.repo, { conclusion: "success", notAcquired: undefined }), gateJob(made.repo, { conclusion: "success", failedSteps: [] })];
  made.host.ciRuns.runs.set(`${made.repo}#${RUN_ID}`, ciRun(passed, { attempt: 10, conclusion: "success" }));
  await lookAtWaiting({ codeHost: made.host, settings: made.settings, now: () => made.clock.now, store: made.store } as unknown as PoolContext);
  assert.deepEqual(made.items(), []);
});

test("HEY-556: what is kept of a pull request nobody follows and no run holds is forgotten at a refresh", async () => {
  const made = await redBoard();
  await exhaust(made);
  made.store.set({ ...made.store.get(), entries: [] });
  await lookAtWaiting({ codeHost: made.host, settings: made.settings, now: () => made.clock.now, store: made.store } as unknown as PoolContext);
  assert.deepEqual([made.items(), loadUnacquired(made.stateDir)], [[], {}]);
});
