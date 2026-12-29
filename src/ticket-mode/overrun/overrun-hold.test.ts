/**
 * HEY-585: a11ign's #5843 had a job that waits for `hold:board` to go stopped as hung. Time under the board's own hold is not running time.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { holdEndOf, mergeHoldEndsPath, recordHoldEnd } from "../merge-holds/ends.ts";
import { mergeHoldsPath, writeHolds } from "../merge-holds/store.ts";
import type { AfterHold, World } from "./overrun-pool.types.ts";
import { AT, CANCELLED, HEAD, jobAt, MINUTE, runningUi, START, URL, world } from "./overrun-pool-fixture.ts";

const UNREAD = "and its longest healthy run took 4 (its steps could not be read)";
const ELSEWHERE = `${URL}0`;

/** Puts a hold of `disarm`'s on the pull request at `url` of `board`, which no round's end lifts. */
const holdOn = (board: World, url = URL): void => writeHolds(board.stateDir, { [url]: { key: "HEY-272", since: START, forPerson: true, byHand: { who: null, at: "2026-12-22T15:00:00Z" } } });

/** A queue record of three removals, of the head `head`. */
const threeRemovals = (head: string) => ({ checkHeads: {}, queueHeads: { [URL]: { head, step: "held" as const, removals: 3, held: true, note: "removed" } } });

const asked = (board: World): string[] => board.host.calls.filter((call) => /^(readUsualDurations|readCheckProgress)\b/.test(call));

/** `ui` of `board` is stopped at 14 minutes, with the words of a pull request never held. */
async function assertJudgedAsToday(board: World): Promise<void> {
  await board.watch(14, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
  assert.equal(board.card(), `ui has run 14 min on ${AT}, ${UNREAD}: stopped, and it will be run again once`);
}

test("HEY-585: a check older than the limit on a pull request held the whole time is not stopped, not rerun and starts no round", async () => {
  const recorded = world();
  holdOn(recorded);
  await assertNotJudged(recorded, 60);
  const removed = world();
  removed.change(threeRemovals(HEAD));
  await assertNotJudged(removed, 60);
});

test("HEY-585: the queue record's hold counts also of an older head, and as the hold a round's record stands in for", async () => {
  const older = world();
  older.host.queues.holdRefusal = "HTTP 403";
  older.change(threeRemovals("0".repeat(40)));
  await assertNotJudged(older, 60);
  const beneath = world();
  beneath.change({ queueHeads: { [URL]: { head: HEAD, step: "round", holding: { before: threeRemovals(HEAD).queueHeads[URL] } } as never } });
  await assertNotJudged(beneath, 60);
});

/** `ui` of `board` is held for 30 minutes by a round's hold, which the sweep then lifts: the board restarts after when `isRestarted`, and the check is left alone at 10 minutes and stopped at 14. */
async function assertStoppedAfterHold(board: World, { isRestarted }: AfterHold): Promise<void> {
  writeHolds(board.stateDir, { [URL]: { key: "HEY-272", since: START } });
  board.change({ outcome: { kind: "needs-human", reason: "r" } as never });
  await assertNotJudged(board, 30);
  board.change({ outcome: { kind: "ready-pr", prs: [{ repo: "atomaut", url: URL }] } });
  await board.sweep();
  assert.equal(await holdEndOf(board.stateDir, URL), board.clock.ms, "the real sweep recorded the end");
  if (isRestarted) board.restart();
  await board.watch(10, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, []);
  await board.watch(4, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
  assert.equal(board.card(), `ui has run 14 min since the board's hold went on ${AT}, ${UNREAD}: stopped, and it will be run again once`);
  await board.watch(1, CANCELLED);
  assert.equal(board.card(), `Reran ui on ${AT}: it ran 14 min after the board's hold went, ${UNREAD}. If it runs too long again, the worker is asked`);
}

/** `ui` has run `minutes` with the pull request as `board` has it: nothing is stopped, rerun, asked or recorded. */
async function assertNotJudged(board: World, minutes: number): Promise<void> {
  await board.watch(minutes, runningUi(1, START));
  assert.deepEqual([board.checks.cancels, board.reruns(), board.round(), board.record(), board.card(), asked(board)], [[], [], null, undefined, null, []]);
}

testEach("HEY-585: the same check is stopped once it has run past the limit after the hold went, and the figures count from then", [
  { name: "on the board that held it", isRestarted: false },
  { name: "after a restart", isRestarted: true },
], async ({ isRestarted }) => assertStoppedAfterHold(world(), { isRestarted }));

test("HEY-585: a check that began after the hold went is timed from its own start, and the quiet time is never longer than the run", async () => {
  const later = world();
  await recordHoldEnd(later.stateDir, { url: URL, at: START - MINUTE });
  await later.watch(14, runningUi(1, START));
  assert.equal(later.card(), `ui has run 14 min on ${AT}, ${UNREAD}: stopped, and it will be run again once`);
  const quiet = world();
  await recordHoldEnd(quiet.stateDir, { url: URL, at: START + 30 * MINUTE });
  quiet.checks.checkProgress.set(jobAt(1), { finishedAt: START, step: null });
  await quiet.watch(44, runningUi(1, START));
  assert.match(quiet.card() ?? "", /^ui has run 14 min since the board's hold went on .*, with no step finished for 14 min,/);
});

test("HEY-585: a pull request with no hold is judged as today, whatever is held elsewhere", async () => {
  const none = world();
  const elsewhere = world();
  holdOn(elsewhere, ELSEWHERE);
  await recordHoldEnd(elsewhere.stateDir, { url: ELSEWHERE, at: START + 10 * MINUTE });
  await assertJudgedAsToday(none);
  await assertJudgedAsToday(elsewhere);
});

test("HEY-585: a refused cancel is not asked again under a hold, and is asked again once the check is past the limit after it", async () => {
  const board = world();
  board.checks.cancelRefusal = "HTTP 409";
  const attempts = (): number => board.host.calls.filter((call) => call === "cancelRuns").length;
  await board.watch(14, runningUi(1, START));
  assert.equal(attempts(), 1);
  holdOn(board);
  await board.watch(1, runningUi(1, START));
  assert.equal(attempts(), 1);
  writeHolds(board.stateDir, {});
  await recordHoldEnd(board.stateDir, { url: URL, at: board.clock.ms });
  await board.watch(10, runningUi(1, START));
  assert.deepEqual([attempts(), board.record()?.rerun?.overrun?.refused], [1, 1], "the record and its count stay");
  await board.watch(1, runningUi(1, START));
  assert.equal(attempts(), 2);
});

test("HEY-585: a cancel the code host already took is finished under a hold", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  holdOn(board);
  await board.watch(1, CANCELLED);
  assert.deepEqual(board.reruns(), [[jobAt(1)]]);
});

test("HEY-585: an unreadable record of holds stops nothing", async () => {
  const board = world();
  writeHolds(board.stateDir, {});
  writeFileSync(mergeHoldsPath(board.stateDir), "not json");
  await assertNotJudged(board, 60);
});

test("HEY-585: an unreadable record of ends is judged as today", async () => {
  const board = world();
  writeHolds(board.stateDir, {});
  writeFileSync(mergeHoldEndsPath(board.stateDir), "not json");
  await board.watch(14, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
});

test("HEY-585: a hold that comes while the check's steps are read stops nothing", async () => {
  const board = world();
  board.host.readCheckProgress = async () => {
    holdOn(board);
    return null;
  };
  await board.watch(14, runningUi(1, START));
  assert.deepEqual([board.checks.cancels, board.record()], [[], undefined]);
});

test("HEY-585: after a hold, a refused cancel waits for the check's own limit, one and a half times its longest run", async () => {
  const board = world({ past: [10, 10, 10, 10, 10].map((minutes) => minutes * MINUTE) });
  board.checks.cancelRefusal = "HTTP 409";
  await board.watch(16, runningUi(1, START));
  await recordHoldEnd(board.stateDir, { url: URL, at: board.clock.ms });
  await board.watch(11, runningUi(1, START));
  assert.equal(board.host.calls.filter((call) => call === "cancelRuns").length, 1, "11 minutes is over the floor, not over 15");
  await board.watch(5, runningUi(1, START));
  assert.equal(board.host.calls.filter((call) => call === "cancelRuns").length, 2);
});
