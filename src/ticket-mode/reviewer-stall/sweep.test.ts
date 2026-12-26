// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-260: a reviewer that retries a provider error, or says nothing, is continued up to three times, then replaced, and reported when that does not recover it. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { paneProgress } from "../../../plugins/atomic-reviewer/progress.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { loadSignals } from "../board-signals/store.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { reviewerPostsAs } from "../pool/standoff/pool-standoff-fixture.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewedRepositoriesOf, reviewerMemoryPath, warmOrigins, writeReviewerMemory, realOriginRun } from "../reviewer-port/reviewer-port.ts";
import { stallsPath } from "./record.ts";
import type { BoardOptions } from "./sweep.types.ts";

const HEAD = "h1";
const MINUTE = 60_000;
const START = Date.parse("2026-12-22T10:00:00Z");

/** The capacity pane (see `plugins/atomic-reviewer/progress.test.ts` for where it comes from), as the atomic reviewer reads it. */
const CAPACITY = paneProgress(readFileSync(new URL("../../../plugins/atomic-reviewer/fixtures/capacity-pane.txt", import.meta.url), "utf8"));
const said = (text: string) => paneProgress(`${text}\n\n• Working (1s • esc to interrupt)\n`);

/** A board with a fake reviewer on pull request 11 at {@link HEAD}, started unless `start` says not, and a clock the test moves: `sweepAt(minute)` sweeps once at that minute. */
async function board({ start = "started" }: BoardOptions = {}) {
  await reviewerPostsAs(REVIEWER_LOGIN);
  const clock = { now: START };
  const fixture = poolFixture({ keys: ["NBF-1"], now: () => clock.now, tickets: { reviewer: "atomic", drafts: false } });
  const repository = reviewedRepositoriesOf(fixture.settings.clones, await warmOrigins(fixture.settings.clones, realOriginRun)).find((each) => each.endsWith("/nbl-ui-netbox"))!;
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(repository, 11, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome }] });
  const restart = () => fixture.restart({ codeHost: host, reviewer });
  let pool = restart();
  if (start === "started") await pool.review(url, { restart: false });
  const ref = { pr: url, head: HEAD };
  const sweepAt = async (minute: number) => { clock.now = START + minute * MINUTE; await pool.recoverStalledReviewers(); };
  const signals = () => loadSignals(fixture.settings.stateDir).filter(({ kind }) => kind === "reviewer-stalled");
  return { fixture, clock, host, reviewer, ref, url, sweepAt, signals, pull: host.pullAt(url)!, restartBoard: () => { pool = restart(); return pool; } };
}

test("the capacity pane: detected at 2 minutes, continued three times 5 minutes apart, then retired and replaced, with never two reviewers", async () => {
  const run = await board();
  const order: string[] = [];
  let minute = 0;
  const { retire, start, nudge } = run.reviewer;
  Object.assign(run.reviewer, {
    nudge: async (...arguments_: Parameters<NonNullable<typeof nudge>>) => { order.push(`nudge ${minute}`); return nudge!(...arguments_); },
    retire: async (...arguments_: Parameters<typeof retire>) => { order.push(`retire ${minute}`); return retire(...arguments_); },
    start: async (...arguments_: Parameters<typeof start>) => { order.push(`start ${minute}`); assert.equal(await run.reviewer.live(run.ref), false, "the retired one is gone"); return start(...arguments_); },
  });
  run.reviewer.progressing(run.ref, CAPACITY);
  const lines = await boardLogOf(async () => {
    for (; minute <= 17; minute += 1) await run.sweepAt(minute);
  });
  assert.deepEqual(order, ["nudge 2", "nudge 7", "nudge 12", "retire 17", "start 17"]);
  assert.deepEqual(run.reviewer.retiredHow, [{ stalled: true }]);
  assert.deepEqual(run.reviewer.startedHow, [undefined, { fallback: true }]);
  assert.ok(lines.some((line) => line.includes("told to continue (3 of 3)") && line.includes("Selected model is at capacity")), lines.join(""));
  assert.ok(lines.some((line) => line.includes("it is retired and another is started")), lines.join(""));
  assert.deepEqual(run.signals(), []);
});

test("a slow reviewer whose pane changes every 9 minutes for an hour is sent nothing", async () => {
  const run = await board();
  for (let minute = 0; minute <= 60; minute += 1) {
    run.reviewer.progressing(run.ref, said(`• step ${Math.floor(minute / 9)}`));
    await run.sweepAt(minute);
  }
  assert.deepEqual([run.reviewer.nudged, run.reviewer.retired, run.signals()], [[], [], []]);
});

test("10 silent minutes is a stall, and a board restarted between the steps does not send a continue twice", async () => {
  const run = await board();
  run.reviewer.progressing(run.ref, said("• Ran npm test"));
  await run.sweepAt(0);
  await run.sweepAt(9);
  assert.equal(run.reviewer.nudged.length, 0);
  await run.sweepAt(10);
  assert.equal(run.reviewer.nudged.length, 1);
  run.restartBoard();
  await run.sweepAt(11);
  await run.sweepAt(15);
  assert.deepEqual([run.reviewer.nudged.length, run.reviewer.retired.length], [1, 0], "quiet for 4 minutes since the continue");
  await run.sweepAt(16);
  assert.deepEqual([run.reviewer.nudged.length, run.reviewer.retired.length], [2, 0]);
});

test("a stall that comes back after a recovery is continued again, and the fourth stall replaces the reviewer", async () => {
  const run = await board();
  let minute = 0;
  const to = async (end: number) => { for (; minute <= end; minute += 1) await run.sweepAt(minute); };
  const stallAfter = async (step: string) => { run.reviewer.progressing(run.ref, said(step)); await to(minute + 11); };
  for (const [step, sent] of [["• one", 1], ["• two", 2], ["• three", 3]] as const) {
    await stallAfter(step);
    assert.deepEqual([run.reviewer.nudged.length, run.reviewer.retired.length], [sent, 0]);
  }
  await stallAfter("• four");
  assert.deepEqual([run.reviewer.nudged.length, run.reviewer.retired.length, run.reviewer.started.length], [3, 1, 2]);
});

test("the time without output is counted across the continues: listed at 18 minutes, between the second and third of them", async () => {
  const run = await board();
  run.reviewer.progressing(run.ref, said("• one"));
  for (let minute = 0; minute <= 17; minute += 1) await run.sweepAt(minute);
  assert.deepEqual(run.signals(), []);
  await run.sweepAt(18);
  assert.deepEqual([run.signals()[0]?.since, run.reviewer.retired.length], [START, 0]);
  assert.match(run.signals()[0]?.reason ?? "", /no new output since 10:00Z; continued at 10:10Z and 10:16Z$/);
});

test("a refused continue counts as a try: the reviewer is replaced after three", async () => {
  const run = await board();
  Object.assign(run.reviewer, { nudge: async () => ({ refusal: "herdr would not send it" }) });
  run.reviewer.progressing(run.ref, CAPACITY);
  for (let minute = 0; minute <= 16; minute += 1) await run.sweepAt(minute);
  assert.equal(run.reviewer.retired.length, 0);
  await run.sweepAt(17);
  assert.deepEqual([run.reviewer.retired.length, run.reviewer.started.length], [1, 2]);
});

test("an error left on the screen by a reviewer that goes on writing is left alone", async () => {
  const run = await board();
  for (let minute = 0; minute <= 8; minute += 1) {
    run.reviewer.progressing(run.ref, { output: `step ${minute}`, error: CAPACITY.error });
    await run.sweepAt(minute);
  }
  assert.deepEqual([run.reviewer.nudged, run.reviewer.retired], [[], []]);
});

test("a review posted before the replacement stops it", async () => {
  const run = await board();
  run.reviewer.progressing(run.ref, CAPACITY);
  await run.sweepAt(0);
  await run.sweepAt(2);
  await run.sweepAt(3);
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: run.clock.now }];
  for (let minute = 4; minute <= 17; minute += 1) await run.sweepAt(minute);
  assert.deepEqual([run.reviewer.retired, run.reviewer.started.length], [[], 1]);
});

test("a failed retire starts nothing, and is reported at once", async () => {
  const run = await board();
  Object.assign(run.reviewer, { retire: async () => ({ refusal: "the workspace would not close" }) });
  run.reviewer.progressing(run.ref, CAPACITY);
  for (let minute = 0; minute <= 17; minute += 1) await run.sweepAt(minute);
  assert.equal(run.reviewer.started.length, 1);
  assert.match(run.signals()[0]?.reason ?? "", /not recovered: .*the workspace would not close/);
});

test("the replacement that stalls too is reported by 20 minutes and left alone, and the signal clears when it says something", async () => {
  const run = await board();
  run.reviewer.progressing(run.ref, CAPACITY);
  for (let minute = 0; minute <= 20; minute += 1) await run.sweepAt(minute);
  assert.deepEqual([run.reviewer.nudged.length, run.reviewer.retired.length, run.reviewer.started.length], [3, 1, 2]);
  const [signal] = run.signals();
  assert.deepEqual([signal?.key, signal?.target, signal?.since], ["NBF-1", run.url, START]);
  assert.match(signal.reason, /Selected model is at capacity.+continued at 10:02Z and 10:07Z and 10:12Z, replaced at 10:17Z, not recovered: the replacement stalled too/);
  assert.equal(signal.act, `review(pull: "${run.url}", restart: true, confirm: true)`);
  for (let minute = 21; minute <= 40; minute += 1) await run.sweepAt(minute);
  assert.deepEqual([run.reviewer.nudged.length, run.reviewer.retired.length], [3, 1], "one replacement a head");
  run.reviewer.progressing(run.ref, said("• reading the diff"));
  await run.sweepAt(41);
  assert.deepEqual(run.signals(), []);
});

test("a head that moves drops the record and its signal", async () => {
  const run = await board();
  Object.assign(run.reviewer, { retire: async () => ({ refusal: "no" }) });
  run.reviewer.progressing(run.ref, CAPACITY);
  for (let minute = 0; minute <= 17; minute += 1) await run.sweepAt(minute);
  assert.equal(run.signals().length, 1);
  run.pull.head = "h2";
  await run.sweepAt(18);
  assert.deepEqual(run.signals(), []);
});

test("an idle reviewer that still shows the provider error is continued; an idle one with no error is left to the reprompt", async () => {
  const run = await board();
  run.reviewer.progressing(run.ref, { ...said("• one"), idle: true });
  for (const minute of [0, 30]) await run.sweepAt(minute);
  assert.equal(run.reviewer.nudged.length, 0);
  run.reviewer.progressing(run.ref, { ...CAPACITY, idle: true });
  for (const minute of [31, 33]) await run.sweepAt(minute);
  assert.equal(run.reviewer.nudged.length, 1);
});

test("a stalled re-reviewer is replaced by a re-review of the block", async () => {
  const run = await board({ start: "none" });
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START - MINUTE, body: "Review of #11 at h1: not-convinced" }];
  const file = reviewerMemoryPath(run.fixture.settings.stateDir);
  const memory = readReviewerMemory(file).memory;
  const key = `${run.url}@${HEAD}`;
  memory.started.add(key);
  memory.rereviewed.add(key);
  memory.looks.set(key, { at: START, body: "", rereview: { replies: [{ author: "worker-bot", url: run.url, text: "not a defect" }] } });
  writeReviewerMemory(file, memory);
  run.restartBoard();
  await run.reviewer.start(run.ref);
  run.reviewer.progressing(run.ref, CAPACITY);
  for (let minute = 0; minute <= 17; minute += 1) await run.sweepAt(minute);
  assert.deepEqual([run.reviewer.retired.length, run.reviewer.started.length], [1, 2]);
  assert.equal(run.reviewer.briefs.at(-1)?.rereview?.replies[0]?.text, "not a defect");
  assert.deepEqual(run.reviewer.startedHow.at(-1), { fallback: true });
});

test("records that cannot be read are no healthy reviewer: a refused restart says so, needs_attention lists it, and both end when the file is repaired", async () => {
  const run = await board();
  const file = stallsPath(run.fixture.settings.stateDir);
  writeFileSync(file, "not json");
  Object.assign(run.reviewer, { retire: async () => ({ refusal: "reviewer-11 is still working" }) });
  await assert.rejects(run.restartBoard().review(run.url, { restart: true }), /is still working; whether it is stalled cannot be read: /);
  await run.sweepAt(1);
  assert.match(run.signals()[0]?.reason ?? "", /^no stalled reviewer is recovered: /);
  assert.equal(run.signals()[0]?.target, file);
  writeFileSync(file, "{}");
  await run.sweepAt(2);
  assert.deepEqual(run.signals(), []);
});
