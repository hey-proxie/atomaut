/** HEY-155: a run whose worker wrote `working` and waits on its own pull request to merge gets that pull request reviewed, as a ready-pr's is, once its required checks are green; the reviewer's block wakes the idle worker at once */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Reviewer } from "../../plugins/contracts/reviewer.types.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled, releasingAfter, until, untilOnly } from "../pool-settle/pool-settled-fixture.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OPENED_FILE } from "../worker-files/worker-files.ts";
import type { AsyncAct, PullFeedbackOptions, Refusal, Restore } from "./pool-wait-own-review.types.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 17, 0, 0, 0);
const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "h1";
const flush = () => poolWorkSettled();
/** Lets what the pool started and did not wait for finish. */

/** The board's log lines while `act` runs. */
async function logged(act: AsyncAct): Promise<string[]> {
  const written: string[] = [];
  const restore = redirectStderr(written);
  try {
    await act();
    return written;
  } finally {
    restore();
  }
}

/** The fake reviewer with its `start` replaced by `start`. */
const reviewerStartingWith = (start: Reviewer["start"]): ReturnType<typeof createFakeReviewer> => ({ ...createFakeReviewer(), start });

/**
 * NBF-1 as the board holds it once its worker opened pull request 1 (`opened`, unless a test says it did not), wrote `working` waiting on it `until` and went idle, over a host whose pull request has `settled` checks and `feedback`. The reviewer is
 * on unless `reviewerOn` is false, and is `reviewer` when a test makes it. `until` is what the wait waits for.
 */
/** Points the board's stderr at `written`, and returns what puts it back. */
function redirectStderr(written: string[]): Restore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

async function waitingOnOwn({ settled = true, feedback = {}, until = "merged", opened = true, reviewerOn = true, reviewer = createFakeReviewer(), holdsAsk = false }: PullFeedbackOptions = {}) {
  await loadReviewerGate();
  let clock = T0;
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, settled, trust: "inside", feedback });
  await reviewer.load();
  const made = poolFixture({ now: () => clock, tickets: { reviewer: "atomic", drafts: false } });
  const pool = made.restart({ codeHost: host, ...(reviewerOn && { reviewer }) });
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const directory = ticketDirectory(made.settings, "NBF-1");
  if (opened) writeFileSync(join(directory, OPENED_FILE), `${JSON.stringify({ repo: REPO, url })}\n`);
  const file = join(directory, "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: `waits for ${url}`, waitingOn: [{ pullRequest: url, until }], until: "2026-12-17T03:00:00Z" }));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(NAME, "idle");
  const quiet = holdsAsk ? () => untilOnly(pool, "the ask for the review it waits on") : flush;
  await pool.tick();
  await quiet();
  const pass = async (ms = MIN) => { clock += ms; await pool.tick(); await quiet(); };
  const passes = async (count: number) => { for (let i = 0; i < count; i += 1) await pass(); };
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE)).map((arguments_) => String(arguments_.at(-1)));
  return { ...made, pool, host, reviewer, url, pull: present(host.pullAt(url), "the pull request at the url"), pass, passes, prompts, tick: () => clock };
}

test("HEY-155: a working outcome waiting on its own pull request to merge gets a reviewer once its required checks are green", async () => {
  const run = await waitingOnOwn();
  await run.passes(2);
  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: HEAD }], "one reviewer, for the head the run waits on");
  assert.equal(run.reviewer.briefs.length, 1, "and given the brief a ready-pr's reviewer is given");
});

test("HEY-155: a pull request whose required checks are red or still running gets no reviewer from the wait", async () => {
  const red = await waitingOnOwn({ feedback: { failing: ["gate"], failures: [{ name: "gate", detailsUrl: null }] } });
  await red.passes(3);
  assert.deepEqual(red.reviewer.started, [], "a red required check is the worker's to fix first");
  const running = await waitingOnOwn({ settled: false, feedback: { pendingRequired: ["gate"] } });
  await running.passes(3);
  assert.deepEqual(running.reviewer.started, [], "a required check still running");
  running.pull.settled = true;
  running.pull.feedback = { pendingRequired: [] };
  await running.passes(2);
  assert.equal(running.reviewer.started.length, 1, "POSITIVE CONTROL: the same pull request is reviewed once its checks settle green");
});

test("HEY-155: a second read, or a sweep at the same head, starts no second reviewer", async () => {
  const run = await waitingOnOwn();
  await run.passes(5);
  await run.pool.reviewNewHeads();
  await flush();
  assert.equal(run.reviewer.started.length, 1, "five reads and a sweep: one reviewer for the head");
  run.pull.head = "h2";
  run.pull.feedback = {};
  await run.passes(2);
  assert.deepEqual(run.reviewer.started.map(({ head }) => head), [HEAD, "h2"], "a new head is a new review");
});

test("HEY-155: a wait until reviewed, and a waited pull request the run did not open, start no reviewer from the wait", async () => {
  const reviewed = await waitingOnOwn({ until: "reviewed" });
  await reviewed.passes(3);
  assert.deepEqual(reviewed.reviewer.started, [], "a wait until reviewed ends on the review itself");
  const stranger = await waitingOnOwn({ opened: false });
  await stranger.passes(3);
  assert.deepEqual(stranger.reviewer.started, [], "a pull request the run did not open is left to the sweeps");
});

test("HEY-155: a pull request that already has a verdict at its head starts no reviewer from the wait", async () => {
  const run = await waitingOnOwn({ feedback: { verdictAtHead: "approved" } });
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: T0 }];
  await run.passes(3);
  assert.deepEqual(run.reviewer.started, []);
});

test("HEY-155: a board with no reviewer logs the refusal once and the wait goes on", async () => {
  const runs: Awaited<ReturnType<typeof waitingOnOwn>>[] = [];
  const lines = await logged(async () => {
    runs.push(await waitingOnOwn({ reviewerOn: false }));
    await runs[0].passes(4);
  });
  const [run] = runs;
  const said = lines.filter((line) => line.includes("the review of") && line.includes("was not started"));
  assert.equal(said.length, 1, "said once, though the pull request is read every minute");
  assert.match(said[0], /^.*NBF-1: the review of .* it waits on was not started: this board starts no reviewer/);
  assert.equal(run.entry("NBF-1").phase, "running", "the run goes on waiting");
  assert.equal(run.entry("NBF-1").working?.waits?.length, 1, "its declared wait is untouched");
});

test("HEY-155: the reviewer's changes-requested verdict on the waited pull request wakes the idle worker at once", async () => {
  const run = await waitingOnOwn();
  await run.passes(2);
  assert.equal(run.reviewer.started.length, 1);
  assert.deepEqual(run.prompts(), [], "nothing is wrong yet: the worker is left waiting");
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: run.tick() }];
  run.pull.feedback = { verdictAtHead: "changes-requested" };
  await run.passes(2);
  assert.equal(run.prompts().length, 1, "told once, at the next read");
  const repository = REPO.replace("/", String.raw`\/`);
  assert.match(run.prompts()[0], new RegExp(String.raw`^A pull request you wait on or opened needs you: ${repository} #1 has a review asking for changes on its current head\. `));
  assert.equal(fakePullUrl(REPO, 1), run.url);
});

test("HEY-155: a start that never answers does not hold back the trouble prompt to the worker, and is not asked again meanwhile", async () => {
  let asks = 0;
  const started = Promise.withResolvers<Refusal>();
  const reviewer = reviewerStartingWith(async () => { asks += 1; return started.promise; });
  await releasingAfter(() => started.resolve({ refusal: "the test is over" }), async () => {
    const run = await waitingOnOwn({ feedback: { conflicting: true }, reviewer, holdsAsk: true });
    await until(() => asks > 0, "the reviewer is asked to start");
    await run.passes(8);
    assert.deepEqual(run.pool.workNames(), ["NBF-1: the ask for the review it waits on"]);
    assert.equal(run.prompts().length, 1, "a conflict at a green head is told to the worker though a start is under way");
    assert.equal(asks, 1, "and the head whose start is under way is not asked for again, though eight minutes have passed");
  });
});

test("HEY-155: a start the host refuses is asked for again once in five minutes, not every minute", async () => {
  let asks = 0;
  const reviewer = reviewerStartingWith(async () => { asks += 1; return { refusal: "no seat is free for a reviewer" }; });
  const run = await waitingOnOwn({ reviewer });
  await run.passes(4);
  assert.equal(asks, 1, "four minutes of reads: one ask");
  await run.passes(2);
  assert.equal(asks, 2, "and once more after five minutes");
});
