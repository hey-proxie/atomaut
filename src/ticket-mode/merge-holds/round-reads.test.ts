/** HEY-694: what a read of a pull request changes of a live round's record. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { feedbackRound, finish } from "../queue/queue-transitions.ts";
import { moveOutcomeHeads } from "../queue/review/queue-pull-heads.ts";
import { ticketTextRead } from "../queue/ticket-reads/queue-held-text.ts";
import { reconcileHolds } from "./review.ts";
import { readWatchedHeads, reconcileRoundScope } from "./round-reads.ts";
import { approvedAt, CONTROL, EMULATOR, entryIn, finishedRun, holdingBoard, inPhase, KEY, roundEnded, unapprovedAt } from "./round-scope-fixture.ts";

const HEADS = { [EMULATOR]: approvedAt("e1"), [CONTROL]: unapprovedAt("c1") };

const scopeOf = (board: ReturnType<typeof boardWithRound>) => entryIn(board.queue()).roundScope;

/** A board with a round running, queued at 1 for feedback on #300, so it spares the approved #552 and has not held #300 yet. */
function boardWithRound() {
  const board = holdingBoard(finishedRun([EMULATOR, CONTROL], HEADS));
  board.change((queue) => inPhase(feedbackRound(queue, KEY, { feedback: `New review feedback on ${CONTROL}, the newest from a.`, now: 1, heads: undefined }), "running"));
  return board;
}

test("HEY-694: a round that pushes to a spared pull request holds it at once", async () => {
  const board = boardWithRound();
  assert.deepEqual(await board.pass(), []);
  await reconcileRoundScope(board.context, EMULATOR, { head: "e1", isApproved: true });
  assert.deepEqual(board.host.queues.holds, [], "the same head is still spared");
  await reconcileRoundScope(board.context, EMULATOR, { head: "e2", isApproved: false });
  assert.deepEqual(board.host.queues.holds, [{ url: EMULATOR, on: true }]);
  assert.deepEqual(scopeOf(board)?.spares, {});
});

test("HEY-694: an approval early in a round holds the pull request the round is for at once", async () => {
  const board = boardWithRound();
  board.setClock(30_000);
  await reconcileRoundScope(board.context, CONTROL, { head: "c1", isApproved: false });
  assert.deepEqual(board.host.queues.holds, []);
  await reconcileRoundScope(board.context, CONTROL, { head: "c1", isApproved: true });
  assert.deepEqual(board.host.queues.holds, [{ url: CONTROL, on: true }]);
});

test("HEY-694: a finished run's record is not changed by a read, and neither is a run with none", async () => {
  const ended = boardWithRound();
  ended.change((queue) => roundEnded(queue, [EMULATOR, CONTROL], 2));
  const before = ended.queue();
  await reconcileRoundScope(ended.context, EMULATOR, { head: "e2", isApproved: true });
  assert.equal(ended.queue(), before);
});

test("HEY-694: a push to a spared pull request is held although the round ended with no answer before a read saw it", async () => {
  const board = boardWithRound();
  board.change((queue) => finish(queue, KEY, { outcome: { kind: "crashed", reason: "r" }, now: 2 }));
  assert.deepEqual(await board.pass(2), [{ url: CONTROL, on: true }]);
  board.host.seedPull("a11ign/announcement-emulator", 552, { head: "e2" });
  board.host.seedPull("a11ign/control", 300, { head: "c1" });
  await readWatchedHeads(board.context);
  assert.deepEqual(board.host.queues.holds, [{ url: EMULATOR, on: true }]);
});

test("HEY-694: the board's own push to a spared pull request does not end the sparing", async () => {
  const board = boardWithRound();
  board.change((queue) => moveOutcomeHeads(queue, KEY, { from: "e1", to: "merged-main" }));
  await reconcileRoundScope(board.context, EMULATOR, { head: "merged-main", isApproved: true });
  assert.deepEqual(board.host.queues.holds, []);
  assert.deepEqual(scopeOf(board)?.spares, { [EMULATOR]: "merged-main" });
});

/** The review state of a pull request at `head`, approved at `reviewed`, or not at all. */
const state = (head: string, reviewed: string | null) => ({ head, reviews: reviewed === null ? [] : [{ author: "a", state: "APPROVED", commit: reviewed, at: 1 }] }) as unknown as ReviewState;

test("HEY-694: the review state the green-head pass reads ends a sparing and takes in an approval", async () => {
  const board = boardWithRound();
  await reconcileHolds(board.context, CONTROL, state("c1", "c0"));
  assert.deepEqual(board.host.queues.holds, [], "an approval of another head is none");
  await reconcileHolds(board.context, CONTROL, state("c1", "c1"));
  assert.deepEqual(board.host.queues.holds.splice(0), [{ url: CONTROL, on: true }]);
  (board.context.reviewerMemory.carried as unknown as Set<string>).add(`${EMULATOR}@e2`);
  await reconcileHolds(board.context, EMULATOR, state("e2", null));
  assert.deepEqual(board.host.queues.holds, [{ url: EMULATOR, on: true }]);
});

test("HEY-694: a push and an approval are read where nobody reviews", async () => {
  const board = boardWithRound();
  board.host.seedPull("a11ign/announcement-emulator", 552, { head: "e2" });
  board.host.seedPull("a11ign/control", 300, { head: "c1" });
  await readWatchedHeads(board.context);
  assert.deepEqual(board.host.queues.holds, [{ url: EMULATOR, on: true }]);
  assert.deepEqual(scopeOf(board)?.unapproved, { [CONTROL]: "c1" });
});

test("HEY-694: a read of a pull request no record names changes nothing, and neither does one of a round that has no record", async () => {
  const board = boardWithRound();
  const before = board.queue();
  await reconcileRoundScope(board.context, "https://github.com/a11ign/other/pull/1", { head: "x", isApproved: true });
  assert.equal(board.queue(), before);
  board.change((queue) => replace(queue, KEY, ({ roundScope: _none, ...entry }) => entry));
  await readWatchedHeads(board.context);
  assert.deepEqual(board.host.queues.holds, []);
});

test("HEY-694: an approval of an earlier head, read where nobody reviews, is none", async () => {
  const board = boardWithRound();
  board.host.seedPull("a11ign/announcement-emulator", 552, { head: "e1" });
  board.host.seedPull("a11ign/control", 300, { head: "c1", record: { reviews: [{ author: "a", state: "APPROVED", commit: "c0", at: 1 }] } } as never);
  await readWatchedHeads(board.context);
  assert.deepEqual(scopeOf(board)?.unapproved, { [CONTROL]: "c1" });
});

test("HEY-694: a run that ended with no answer is owed nothing new for a spared pull request read at the same head", async () => {
  const board = boardWithRound();
  board.change((queue) => finish(queue, KEY, { outcome: { kind: "crashed", reason: "r" }, now: 2 }));
  const before = board.queue();
  await reconcileRoundScope(board.context, EMULATOR, { head: "e1", isApproved: true });
  await reconcileRoundScope(board.context, CONTROL, { head: "c2", isApproved: true });
  assert.equal(board.queue(), before, "nor for one the round did not spare");
});

/** A board with a round running, queued at 1 for feedback on #300, that spares #552, which nobody has approved. */
function boardSparingUnapproved() {
  const board = holdingBoard(finishedRun([EMULATOR, CONTROL], { [EMULATOR]: unapprovedAt("e1"), [CONTROL]: approvedAt("c1") }));
  board.change((queue) => inPhase(feedbackRound(queue, KEY, { feedback: CONTROL, now: 1, heads: undefined }), "running"));
  return board;
}

test("HEY-694: an unapproved pull request that a later Decision takes out of sparing waits the three minutes", async () => {
  const board = boardSparingUnapproved();
  assert.deepEqual(await board.pass(), [{ url: CONTROL, on: true }]);
  board.change((queue) => ticketTextRead(queue, KEY, { description: "## Decisions\n\n* **Decision:** rebase announcement-emulator#552.", updatedAt: null }));
  assert.deepEqual(await board.pass(180_000), []);
  assert.deepEqual(await board.pass(180_001), [{ url: EMULATOR, on: true }]);
});

test("HEY-694: a round that ends with no answer owes no hold to an unapproved pull request it spared", async () => {
  const board = boardSparingUnapproved();
  await board.pass();
  board.change((queue) => finish(queue, KEY, { outcome: { kind: "crashed", reason: "r" }, now: 2 }));
  assert.deepEqual(await board.pass(2), []);
});
