/**
 * HEY-694: the reason label follows the reason, on a board and a fake code host: a steady board makes no call, a lift takes it off, a refusal leaves the hold and is asked again, and a restart keeps what was put.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { feedbackRound } from "../queue/queue-transitions.ts";
import { reasonLabelsPath } from "./reason-labels.ts";
import { approvedAt, CONTROL, EMULATOR, finishedRun, holdingBoard, inPhase, KEY, roundEnded } from "./round-scope-fixture.ts";
import { amendHolds, readHolds } from "./store.ts";
import { labellingOf, sweepMergeHolds } from "./sweep.ts";

const ROUND = `reviewer requested changes on ${CONTROL} at c1: fix what its review found, then push.`;

/** One pass of the holds of `context`, and the labels it starts. */
async function swept(context: Parameters<typeof sweepMergeHolds>[0]): Promise<void> {
  await sweepMergeHolds(context);
  await labellingOf(context);
}

/** A board whose run has a round for the approved #300, and the label calls each pass made. */
function labelled() {
  const board = holdingBoard(finishedRun([CONTROL], { [CONTROL]: approvedAt("c1") }));
  board.change((queue) => inPhase(feedbackRound(queue, KEY, { feedback: ROUND, now: 10, heads: undefined }), "running"));
  const calls = async () => {
    await board.pass(20);
    await labellingOf(board.context);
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
  await swept(restarted);
  assert.deepEqual(board.host.calls.filter((each) => each.startsWith("labelHoldReason")), []);
  board.change((queue) => roundEnded(queue, [CONTROL], 30));
  await swept(restarted);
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
  unheard.host.readPullState = async (url) => (url === CONTROL ? "MERGED" : "OPEN");
  assert.deepEqual([await unheard.calls(), unheard.put()], [[], {}]);
});

test("HEY-694: a hold already there at the upgrade is labelled on the first pass", async () => {
  const board = labelled();
  await board.calls();
  rmSync(reasonLabelsPath(board.context.settings.stateDir));
  board.host.calls.length = 0;
  await swept({ ...board.context });
  assert.deepEqual(board.host.calls.filter((each) => each.startsWith("labelHoldReason")), [call("worker is fixing", "")]);
});

test("HEY-694: a record of labels that cannot be read changes no label and no hold, and a code host with no labelHoldReason holds as before", async () => {
  const unreadable = labelled();
  await unreadable.calls();
  writeFileSync(reasonLabelsPath(unreadable.context.settings.stateDir), "not json");
  amendHolds(unreadable.context.settings.stateDir, (holds) => withoutKeys(holds, CONTROL));
  await swept({ ...unreadable.context });
  assert.deepEqual(unreadable.host.calls.filter((each) => each.startsWith("labelHoldReason")), []);
  assert.equal(readHolds(unreadable.context.settings.stateDir)[CONTROL]?.key, KEY, "the hold is placed again");
  const older = labelled();
  Object.assign(older.host, { labelHoldReason: undefined });
  assert.deepEqual([await older.calls(), older.host.queues.held.has(CONTROL), sweepMergeHolds(older.context), labellingOf(older.context)], [[], true, null, undefined]);
});

test("HEY-694: no hold and no caller waits for a label: a sweep answers while the label call is still under way", async () => {
  const board = labelled();
  const label = Promise.withResolvers<boolean>();
  board.host.labelHoldReason = () => label.promise;
  await sweepMergeHolds(board.context);
  assert.deepEqual(board.host.queues.holds.map(({ on }) => on), [true]);
  assert.notEqual(labellingOf(board.context), undefined, "the label is still being put");
  amendHolds(board.context.settings.stateDir, (holds) => ({ ...holds, [CONTROL]: { ...present(holds[CONTROL], "the hold"), refused: true } }));
  await sweepMergeHolds(board.context);
  assert.deepEqual(board.host.queues.holds.map(({ on }) => on), [true, true]);
  label.resolve(true);
  await labellingOf(board.context);
});

test("HEY-694: a change the code host may have half made is taken off when the reason changes again or the hold lifts", async () => {
  const board = labelled();
  await board.calls();
  const ask = present(board.host.labelHoldReason, "the fake's operation");
  board.host.labelHoldReason = async (url, change) => {
    await ask(url, change);
    throw new Error("the read back failed");
  };
  board.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "finished", outcome: { kind: "crashed", reason: "r" } })));
  await board.calls();
  board.host.labelHoldReason = ask;
  board.change((queue) => roundEnded(queue, [CONTROL], 30));
  assert.deepEqual(await board.calls(), [call("", "worker is fixing,worker stopped")]);
  assert.deepEqual([board.host.queues.reasons.get(CONTROL), board.put()], [[], {}]);
});

test("HEY-694: a label written after its board's state directory is gone does not bring the directory back", async () => {
  const board = labelled();
  const label = Promise.withResolvers<boolean>();
  board.host.labelHoldReason = () => label.promise;
  await sweepMergeHolds(board.context);
  rmSync(board.context.settings.stateDir, { recursive: true });
  label.resolve(true);
  await labellingOf(board.context);
  assert.equal(existsSync(reasonLabelsPath(board.context.settings.stateDir)), false);
});

test("HEY-694: nothing is asked of the code host while what may be put cannot be recorded first", async () => {
  const board = labelled();
  mkdirSync(`${reasonLabelsPath(board.context.settings.stateDir)}.tmp`, { recursive: true });
  assert.deepEqual(await board.calls(), []);
});

test("HEY-694: the record keeps the label of every held pull request", async () => {
  const board = labelled();
  amendHolds(board.context.settings.stateDir, (holds) => ({ ...holds, [EMULATOR]: { key: KEY, since: 1, byHand: { who: null, at: "t" } } }));
  await board.calls();
  assert.deepEqual(board.put(), { [CONTROL]: "worker is fixing", [EMULATOR]: "held by a person" });
});

test("HEY-694: the fake code host keeps a pull request's other labels through a change", async () => {
  const board = labelled();
  await board.host.labelHoldReason?.(CONTROL, { put: "waits for review" });
  await board.host.labelHoldReason?.(CONTROL, { put: "worker stopped" });
  assert.deepEqual(board.host.queues.reasons.get(CONTROL), ["waits for review", "worker stopped"]);
});

test("HEY-694: a pull request held for three removals keeps its reason when its ticket leaves the queue, as it keeps hold:board", async () => {
  const board = labelled();
  await board.calls();
  const removed = { head: "c1", step: "held", removals: 3, held: true } as const;
  board.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "control", url: CONTROL }] }, queueHeads: { [CONTROL]: removed } })));
  assert.deepEqual(await board.calls(), [call("kept failing in the queue", "worker is fixing")]);
  board.change((queue) => ({ ...queue, entries: [] }));
  assert.deepEqual(await board.calls(), []);
  assert.equal(board.put()[CONTROL], "kept failing in the queue");
});

test("HEY-694: a change left unasked because the record could not be written is asked once it can be, a label put and a label taken off alike", async () => {
  const board = labelled();
  const blocked = `${reasonLabelsPath(board.context.settings.stateDir)}.tmp`;
  mkdirSync(blocked, { recursive: true });
  assert.deepEqual(await board.calls(), []);
  rmSync(blocked, { recursive: true });
  assert.deepEqual(await board.calls(), [call("worker is fixing", "")], "the next pass asks for the label");
  mkdirSync(blocked);
  board.change((queue) => roundEnded(queue, [CONTROL], 30));
  assert.deepEqual(await board.calls(), []);
  rmSync(blocked, { recursive: true });
  assert.deepEqual(await board.calls(), [call("", "worker is fixing")], "and for the take-off");
});
