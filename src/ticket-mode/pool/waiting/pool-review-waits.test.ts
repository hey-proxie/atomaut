import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { Reply } from "../../../plugins/contracts/code-host/review.types.ts";
import { fakePullUrl } from "../../../plugins/fakes/code-host.ts";
import { workingNote } from "../../board-view/pull-status-and-notes/run-notes.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { recordReviewWait } from "../../queue/waits/queue-wait-pulls.ts";
import { CHANGES, flush, MIN, NAME, reasonOf, T0, TOOLCHAIN, waitingRun } from "./pool-wait-pulls.test.support.ts";
import type { SeededPull, ToldRunOptions } from "./pool-wait-pulls.types.ts";

/**
 * The time `minutes` after the fixture's start, as an outcome writes it.
 * @param minutes the minutes after the start
 */
const isoAfter = (minutes: number): string => new Date(T0 + minutes * MIN).toISOString();

const READINGS = "two dev_loop.sh readings under Monitor";
const SPENT = /; it has moved the end of its wait on 3 times for this review without a push or a reply, the most a run may, and now waits for two dev_loop\.sh readings under Monitor until \d\d:\d\dZ$/;

/**
 * A fourth move whose replies are still being read, with the answer held until `answer` is called.
 * @returns the run, and the release of the held read
 */
async function fourthMoveHeld() {
  const run = await movedThreeTimes();
  const replies = Promise.withResolvers<Reply[]>();
  run.host.readReplies = () => replies.promise;
  await run.declare(230);
  const answer = async (read: Reply[] = []) => {
    replies.resolve(read);
    await flush();
    await flush();
  };
  return { run, answer };
}

/**
 * A run past the hour that has moved its wait on the three times it may: it is at minute 66, with the latest `until` at minute 200.
 * @param options what the run has already used, as `toldRun` takes it
 */
async function movedThreeTimes(options: ToldRunOptions = {}) {
  const run = await toldRun(options);
  await run.passes(56);
  for (const until of [90, 120, 150, 200]) await run.declare(until);
  assert.equal(run.run().phase, "running", "a first wait and three moves are left alone");
  assert.equal(run.run().reviewWaits?.[run.url]?.moves, 3);
  return run;
}

/**
 * NBF-1 whose changes-requested review its worker has been told of at minute 0, with the clock at minute 2.
 * @param options what the run has already used
 * @param options.hasFreshAgentLeft whether the run may still get its one fresh agent
 */
async function toldRun({ hasFreshAgentLeft = false }: ToldRunOptions = {}) {
  const run = await waitingRun({ feedback: CHANGES });
  const own = { opened: [{ repo: TOOLCHAIN, url: run.url }], ...(!hasFreshAgentLeft && { fallbacks: ["standing-block" as const] }) };
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, ...own })) });
  await run.passes(2);
  const declare = async (until: number, waitingOn: string = READINGS) => {
    await run.write({ kind: "working", reason: "queued behind a full pass", waitingOn, until: isoAfter(until) });
    await run.passes(2);
  };
  return { ...run, declare };
}

test("HEY-495: a run that declared a wait with an until past the hour is left alone, its card says what it waits for, and it is escalated once the until has passed", async () => {
  const run = await toldRun();
  await run.declare(164);
  await run.passes(57);
  assert.deepEqual([run.run().phase, run.run().fallbacks, run.run().freshAgent, runStatus(run.run())], ["running", ["standing-block"], undefined, "waiting"], "minute 61");
  assert.match(workingNote(run.run())?.text ?? "", /^Waiting on background work: two dev_loop\.sh readings under Monitor, until \d\d:\d\d$/);
  await run.passes(107);
  assert.equal(run.run().phase, "running", "minute 168: the worker woken at the until has five minutes");
  await run.passes(2);
  assert.equal(run.run().outcome?.kind, "needs-human");
  assert.match(reasonOf(run.run()), /a11ign\/toolchain #60 has had a review asking for changes since 10:00Z, and the run is idle waiting on it: its worker was told at 10:00Z and has not pushed$/);
});

test("HEY-495: a run that waits on the review itself, or gives no until, is escalated at the hour as before", async () => {
  const blocked = fakePullUrl(TOOLCHAIN, 60);
  const notes = [
    { waitingOn: [{ pullRequest: blocked, until: "merged" }], until: isoAfter(300) },
    { waitingOn: "the re-review of #60", until: isoAfter(300) },
    { waitingOn: READINGS },
    { until: isoAfter(300) },
  ];
  for (const note of notes) await assertEscalatedAtTheHour(note);
});

/**
 * Declare `note` shortly before the hour, and expect the run to be escalated at it.
 * @param note what the worker's outcome says of its wait
 */
async function assertEscalatedAtTheHour(note: object): Promise<void> {
  const run = await toldRun();
  await run.passes(53);
  await run.write({ kind: "working", reason: "waits", ...note });
  await run.passes(6);
  assert.equal(run.run().outcome?.kind, "needs-human", JSON.stringify(note));
  assert.match(reasonOf(run.run()), /has not pushed$/);
}

test("HEY-495: a fourth move of the until for one review is escalated, and the item says so", async () => {
  const run = await movedThreeTimes();
  await run.declare(230);
  assert.equal(run.run().outcome?.kind, "needs-human");
  assert.match(reasonOf(run.run()), SPENT);
});

test("HEY-495: a push starts the count of moves over", async () => {
  const run = await movedThreeTimes();
  run.pull.head = "head-61";
  await run.passes(2);
  await run.declare(300);
  await run.passes(62);
  assert.deepEqual([run.run().phase, run.run().reviewWaits?.[run.url]?.moves, run.run().reviewWaits?.[run.url]?.head], ["running", 0, "head-61"]);
});

test("HEY-495: a reply by the worker's account starts the count of moves over, and one reply does so once", async () => {
  const run = await movedThreeTimes();
  const author = await run.host.readOwnLogin();
  run.pull.replies = [{ author: present(author, "the login of the worker's own account"), at: T0 + 65 * MIN, url: `${run.url}#comment-1`, text: "answered" }];
  await run.declare(230);
  assert.deepEqual([run.run().phase, run.run().reviewWaits?.[run.url]?.moves], ["running", 0]);
  assert.ok((run.run().reviewWaits?.[run.url]?.since ?? 0) > T0 + 65 * MIN, "the count starts after the reply that restarted it");
  for (const until of [260, 290, 320, 350]) await run.declare(until);
  assert.equal(run.run().outcome?.kind, "needs-human");
});

test("HEY-679: the board's comment on why it holds the pull request starts no count of moves over", async () => {
  const run = await movedThreeTimes();
  const author = present(await run.host.readOwnLogin(), "the login of the worker's own account");
  run.pull.replies = [{ author, at: T0 + 65 * MIN, url: `${run.url}#comment-1`, text: "<!-- board-hold -->\nHeld by the board since 14:04Z." }];
  await run.declare(230);
  assert.equal(run.run().outcome?.kind, "needs-human");
});

test("HEY-495: replies that cannot be read escalate nothing, and the next read asks again", async () => {
  const run = await movedThreeTimes();
  const read = run.host.readReplies.bind(run.host);
  run.host.readReplies = async () => null;
  await run.declare(230);
  assert.deepEqual([run.run().phase, run.run().reviewWaits?.[run.url]?.moves], ["running", 3]);
  run.host.readReplies = read;
  await run.passes(1);
  assert.equal(run.run().outcome?.kind, "needs-human");
});

test("HEY-495: a fresh agent on the same head gets no new moves", async () => {
  const run = await movedThreeTimes({ hasFreshAgentLeft: true });
  await run.declare(230);
  assert.match(run.run().freshAgent?.why ?? "", SPENT);
  assert.equal(run.run().reviewWaits?.[run.url]?.moves, 3, "the count is kept on the run");
  run.status.set(NAME, "working");
  await run.pass();
  await run.declare(400);
  await run.passes(60);
  assert.equal(run.run().outcome?.kind, "needs-human");
  assert.match(reasonOf(run.run()), SPENT);
});

test("HEY-495: a newer outcome written while the replies are read is not ended on the wait before it", async () => {
  const { run, answer } = await fourthMoveHeld();
  await run.write({ kind: "working", reason: "now a build", waitingOn: "a build", until: new Date(T0 + 100 * MIN).toISOString() });
  await answer();
  assert.deepEqual([run.run().phase, run.run().outcome], ["running", undefined]);
});

test("HEY-495: a worker seen at work while the replies are read is not ended", async () => {
  const { run, answer } = await fourthMoveHeld();
  run.status.set(NAME, "working");
  await run.pass();
  await answer();
  assert.deepEqual([run.run().phase, run.run().outcome], ["running", undefined]);
});

test("HEY-495: a run started again while the replies are read keeps the count it had", async () => {
  const { run, answer } = await fourthMoveHeld();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, workspace: "w9", startedAt: (entry.startedAt ?? 0) + 1 })) });
  await answer([{ author: "any", at: T0 + 65 * MIN, url: `${run.url}#comment-1`, text: "answered" }]);
  assert.equal(run.run().reviewWaits?.[run.url]?.moves, 3);
});

test("HEY-495: a run started again while the replies are read is not ended by the watch of the run before", async () => {
  const { run, answer } = await fourthMoveHeld();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, workspace: "w9", startedAt: (entry.startedAt ?? 0) + 1 })) });
  await answer();
  assert.deepEqual([run.run().phase, run.run().outcome], ["running", undefined]);
});

test("HEY-495: a run a person stopped while the replies are read keeps the person's end", async () => {
  const { run, answer } = await fourthMoveHeld();
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, phase: "finished" as const, outcome: { kind: "checked" as const, reason: "stopped by a person" } })) });
  await answer();
  assert.equal(run.run().outcome?.kind, "checked");
});

/**
 * A run just past the hour, within the five minutes a merged wait's wake allows, that waits on the merge of a second pull request, which `seeded` describes.
 * @param seeded what the code host says of the second pull request
 */
async function assertHeldByWaitOnOtherPull(seeded: SeededPull): Promise<void> {
  const run = await toldRun();
  const { url } = run.host.seedPull("a11ign/lab", 9, seeded);
  await run.passes(56);
  await run.write({ kind: "working", reason: "waits for another", waitingOn: [{ pullRequest: url, until: "merged" }], until: new Date(T0 + 300 * MIN).toISOString() });
  await run.passes(3);
  assert.equal(run.run().phase, "running", JSON.stringify(seeded));
}

test("HEY-495: a wait on another pull request that no review blocks, open or already merged, holds the hour off", async () => {
  await assertHeldByWaitOnOtherPull({});
  await assertHeldByWaitOnOtherPull({ state: "merged", feedback: { verdictAtHead: "changes-requested" } });
});

test("HEY-495: a code host that reads no replies still holds the bound", async () => {
  const run = await movedThreeTimes();
  Object.assign(run.host, { readReplies: undefined });
  await run.declare(230);
  assert.match(reasonOf(run.run()), SPENT);
});

test("HEY-495: a count kept for one pull request leaves the count of another", () => {
  const wait = { head: "a", until: 1, moves: 0, since: 1 };
  const queue = { entries: [{ ticket: { key: "NBF-1" }, reviewWaits: { first: wait } }] } as unknown as Queue;
  assert.deepEqual(recordReviewWait(queue, "NBF-1", { url: "second", wait }).entries[0].reviewWaits, { first: wait, second: wait });
});
