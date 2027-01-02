/**
 * HEY-694: the reason label follows the reason, on a board and a fake code host: a steady board makes no call, a lift takes it off, a refusal leaves the hold and is asked again, and a restart keeps what was put.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { feedbackRound } from "../queue/queue-transitions.ts";
import { reasonLabelsPath } from "./reason-labels.ts";
import { approvedAt, CONTROL, finishedRun, holdingBoard, inPhase, KEY, roundEnded } from "./round-scope-fixture.ts";
import { amendHolds, readHolds } from "./store.ts";
import { sweepMergeHolds } from "./sweep.ts";

const ROUND = `reviewer requested changes on ${CONTROL} at c1: fix what its review found, then push.`;

/** Lets the passes under way go on as far as they can. */
const turns = () => setTimeout(20);

/** A board whose run has a round for the approved #300, and the label calls each pass made. */
function labelled() {
  const board = holdingBoard(finishedRun([CONTROL], { [CONTROL]: approvedAt("c1") }));
  board.change((queue) => inPhase(feedbackRound(queue, KEY, { feedback: ROUND, now: 10, heads: undefined }), "running"));
  const calls = async () => {
    await board.pass(20);
    return board.host.calls.splice(0).filter((call) => call.startsWith("labelHoldReason"));
  };
  const put = () => JSON.parse(readFileSync(reasonLabelsPath(board.context.settings.stateDir), "utf8")) as Record<string, string>;
  return { ...board, calls, put };
}

const call = (put: string, takeOff: string) => `labelHoldReason ${CONTROL} +${put} -${takeOff}`;

test("HEY-694: the label is put with the hold, changed when the reason changes, and taken off with the hold, with no call in between", async () => {
  const board = labelled();
  assert.deepEqual(await board.calls(), [call("worker is fixing", "")]);
  assert.deepEqual(board.host.queues.reasons.get(CONTROL), ["worker is fixing"]);
  assert.equal(sweepMergeHolds(board.context), null, "a steady board has nothing to do");
  board.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "finished", outcome: { kind: "crashed", reason: "r" } })));
  assert.deepEqual(await board.calls(), [call("worker stopped", "worker is fixing")], "a change of reason alone is a pass with something to do");
  board.change((queue) => roundEnded(queue, [CONTROL], 30));
  assert.deepEqual(await board.calls(), [call("", "worker stopped")]);
  assert.deepEqual([board.host.queues.reasons.get(CONTROL), board.put()], [[], {}]);
});

test("HEY-694: a label the code host refuses never stops the hold, and is asked again on the next pass", async () => {
  const board = labelled();
  const ask = present(board.host.labelHoldReason, "the fake's operation");
  board.host.labelHoldReason = async () => { throw new Error("HTTP 403"); };
  await board.calls();
  assert.deepEqual([board.host.queues.held.has(CONTROL), readHolds(board.context.settings.stateDir)[CONTROL]?.refused], [true, undefined]);
  board.host.labelHoldReason = async () => false;
  await board.calls();
  board.host.labelHoldReason = ask;
  assert.deepEqual(await board.calls(), [call("worker is fixing", "")], "neither refusal was recorded as put");
});

test("HEY-694: what was put is kept on disk, so after a restart the same reason makes no call and a lift still takes it off", async () => {
  const board = labelled();
  await board.calls();
  const restarted = { ...board.context };
  await sweepMergeHolds(restarted);
  assert.deepEqual(board.host.calls.filter((each) => each.startsWith("labelHoldReason")), []);
  board.change((queue) => roundEnded(queue, [CONTROL], 30));
  await sweepMergeHolds(restarted);
  assert.equal(board.host.calls.includes(call("", "worker is fixing")), true);
});

test("HEY-694: a pull request that merged is dropped from the record with no label call, whether the queue knows it or only the code host", async () => {
  const known = labelled();
  await known.calls();
  known.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, pullStates: { [CONTROL]: "merged" } })));
  assert.deepEqual([await known.calls(), known.put()], [[], {}]);
  const unheard = labelled();
  await unheard.calls();
  unheard.change((queue) => roundEnded(queue, [CONTROL], 30));
  unheard.host.readPullState = async () => "MERGED";
  assert.deepEqual([await unheard.calls(), unheard.put()], [[], {}]);
});

test("HEY-694: a hold already there at the upgrade is labelled on the first pass", async () => {
  const board = labelled();
  await board.pass(20);
  rmSync(reasonLabelsPath(board.context.settings.stateDir));
  board.host.calls.length = 0;
  await sweepMergeHolds({ ...board.context });
  assert.deepEqual(board.host.calls.filter((each) => each.startsWith("labelHoldReason")), [call("worker is fixing", "")]);
});

test("HEY-694: a record of labels that cannot be read changes no label and no hold, and a code host with no labelHoldReason holds as before", async () => {
  const unreadable = labelled();
  await unreadable.calls();
  writeFileSync(reasonLabelsPath(unreadable.context.settings.stateDir), "not json");
  amendHolds(unreadable.context.settings.stateDir, (holds) => withoutKeys(holds, CONTROL));
  await sweepMergeHolds({ ...unreadable.context });
  assert.deepEqual(unreadable.host.calls.filter((each) => each.startsWith("labelHoldReason")), []);
  assert.equal(readHolds(unreadable.context.settings.stateDir)[CONTROL]?.key, KEY, "the hold is placed again");
  const older = labelled();
  Object.assign(older.host, { labelHoldReason: undefined });
  assert.deepEqual([await older.calls(), older.host.queues.held.has(CONTROL), sweepMergeHolds(older.context)], [[], true, null]);
});

test("HEY-694: no hold waits for a label: one due while a label call is under way is placed at once", async () => {
  const board = labelled();
  const label = Promise.withResolvers<boolean>();
  board.host.labelHoldReason = () => label.promise;
  const first = sweepMergeHolds(board.context);
  await turns();
  amendHolds(board.context.settings.stateDir, (holds) => ({ ...holds, [CONTROL]: { ...present(holds[CONTROL], "the hold"), refused: true } }));
  const second = sweepMergeHolds(board.context);
  await turns();
  assert.deepEqual(board.host.queues.holds.map(({ on }) => on), [true, true]);
  label.resolve(true);
  await Promise.all([first, second]);
});
