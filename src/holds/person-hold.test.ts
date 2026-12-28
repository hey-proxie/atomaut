import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import type { HoldEvent } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { AT_2328, BOARD, BOARD_QUEUED, BOARD_READIED, DEQUEUED, DRAFTED, HEAD, HOLD_CASES, NEW_HEAD, PERSON_QUEUED, PERSON_READIED, push, QUEUED, review } from "./person-hold.fixtures.ts";
import { personHoldLine, personHoldOf, personHoldWords } from "./person-hold.ts";

const holdOf = (events: readonly HoldEvent[], head = HEAD) => personHoldOf({ events, head, own: BOARD });

test("HEY-305: a person's draft and dequeue of #2603 hold it, named by who, how and when", () => {
  assert.deepEqual(holdOf(AT_2328), { by: "DanBeckDev", how: "dequeue", at: "2026-12-22T23:28:08Z" });
  assert.deepEqual(holdOf([QUEUED, DRAFTED]), { by: "DanBeckDev", how: "draft", at: "2026-12-22T23:27:56Z" });
  const draftHold = present(holdOf([DRAFTED]), "the hold a draft puts on the pull");
  assert.equal(personHoldWords(draftHold), "held by DanBeckDev (made a draft at 2026-12-22T23:27:56Z)");
});

test("HEY-305: what the board's own accounts do never lifts a person's hold, in either spelling of an App", () => {
  assert.equal(holdOf([...AT_2328, BOARD_READIED, BOARD_QUEUED])?.by, "DanBeckDev");
  const spelled = [...AT_2328, { ...BOARD_READIED, actor: { login: "Atomaut-Scheduler[bot]" } }];
  assert.equal(holdOf(spelled)?.by, "DanBeckDev");
});

test("HEY-305: a person who marks it ready or queues it lifts the hold", () => {
  assert.equal(holdOf([...AT_2328, PERSON_READIED]), null);
  assert.equal(holdOf([...AT_2328, PERSON_QUEUED]), null);
});

test("HEY-305: a new commit lifts the hold only once it is approved or refused at the head", () => {
  assert.equal(holdOf([...AT_2328, push(NEW_HEAD), review(NEW_HEAD)], NEW_HEAD), null);
  assert.equal(holdOf([...AT_2328, push(NEW_HEAD), review(NEW_HEAD, "CHANGES_REQUESTED")], NEW_HEAD), null);
  assert.equal(holdOf([...AT_2328, { __typename: "HeadRefForcePushedEvent" }, review(NEW_HEAD)], NEW_HEAD), null);
  for (const [why, after] of [["no review", [push(NEW_HEAD)]], ["a comment only", [push(NEW_HEAD), review(NEW_HEAD, "COMMENTED")]], ["a review of the old head", [push(NEW_HEAD), review(HEAD)]], ["no push, the same head approved again", [review(NEW_HEAD)]]] as const) {
    assert.equal(holdOf([...AT_2328, ...after], NEW_HEAD)?.by, "DanBeckDev", why);
  }
});

test("HEY-305: the queue's own removals and the board's own draft or dequeue are no hold", () => {
  for (const reason of ["failed_checks", "merge_conflict", "merged"]) assert.equal(holdOf([QUEUED, { ...DEQUEUED, reason }]), null, reason);
  assert.equal(holdOf([{ ...DRAFTED, actor: { login: "atomaut-workers" } }, { ...DEQUEUED, actor: { login: "atomaut-scheduler" } }]), null);
  assert.equal(holdOf([]), null);
});

test("HEY-305: an actor GitHub does not name is a person: an unknown must not merge", () => {
  assert.deepEqual(holdOf([{ ...DRAFTED, actor: JSON.parse("null") }]), { by: null, how: "draft", at: DRAFTED.createdAt });
  assert.equal(holdOf([DRAFTED, { ...BOARD_READIED, actor: JSON.parse("null") }]), null, "and their ready is a person's");
});

test("HEY-305: the table of cases the arm job's mirror is run against too", () => {
  for (const { name, events, head, by } of HOLD_CASES) {
    const hold = holdOf(events, head ?? HEAD);
    assert.equal(hold === null ? null : hold.by ?? "a person the code host does not name", by, name);
  }
});

test("HEY-305: the card's line says who, what, when and what ends it", () => {
  const draftHold = present(holdOf([DRAFTED]), "the hold a draft puts on the pull");
  assert.equal(personHoldLine(draftHold), "Held by DanBeckDev (made a draft at 23:27 UTC): the board leaves it until a person marks it ready or a new commit is reviewed");
  const dequeueHold = present(holdOf([DEQUEUED]), "the hold a dequeue puts on the pull");
  assert.equal(personHoldLine(dequeueHold), "Held by DanBeckDev (taken out of the merge queue at 23:28 UTC): the board leaves it until a person marks it ready or a new commit is reviewed");
});

test("HEY-545: the arming events the timeline now carries neither hold a pull request nor lift a hold", () => {
  const arming = ["AutoMergeEnabledEvent", "AutoSquashEnabledEvent", "AutoRebaseEnabledEvent", "AutoMergeDisabledEvent"].map((type) => ({ __typename: type, actor: { login: "DanBeckDev" }, createdAt: "2026-12-22T23:30:00Z" }));
  assert.equal(holdOf(arming), null);
  assert.equal(holdOf([...AT_2328, ...arming])?.how, "dequeue");
});
