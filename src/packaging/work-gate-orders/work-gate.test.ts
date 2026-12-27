/**
 * #912: six sessions held standing crons to ask questions one API call answers, so the failures that matter are the ones that would put the org back to sleep or wake all of it.
 * A refused read must never read as quiet: both readers return `null` for a refusal, never `[]`, because a refused `gh` exits non-zero with empty stdout.
 * The positive controls matter as much, because a `decide` that returned `[]` for everything would satisfy every no-order case and wake nobody.
 * The gate remembers a rate-limit refusal for the process, so `beforeEach` must clear it.
 * The wake modules imported below run nothing on import.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { refusedReadCount, SHARED_OUTAGE_READS, sharedReadOutage, markOutageReads } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { readPrs, EXIT } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readReadyRows } from "../../work-gate/reads.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { escalateStuck } from "../../wake/merge-queue-wait.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import { seedWorld, noGh } from "../work-gate/gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/** A read whose `gh` call was refused: it exits non-zero with empty stdout. */
const refusing = () => { throw new Error("gh exited non-zero with empty stdout"); };

test("#1286: a refused read returns null, an empty one returns [] -- and they are not the same", () => {
  assert.equal(readPrs({ run: refusing }), null, "a refused PR read is null, NEVER [] -- [] reads as an empty queue");
  assert.equal(readReadyRows(refusing), null, "a refused Ready read is null, NEVER []");

  assert.deepEqual(readPrs({ run: () => "[]" }), [], "an empty queue is [] and means quiet");
  assert.deepEqual(readReadyRows(() => connectionOf([])), []);

  assert.equal(readPrs({ run: () => '{"message":"Bad credentials"}' }), null);
});

test("#912: the exit contract keeps its states (PACED is PARTIAL's twin, agent-org#1414), and 0 is QUIET on purpose", () => {
  assert.deepEqual(EXIT, { QUIET: 0, WORK: 1, CANNOT_ASK: 2, PARTIAL: 3, PACED: 4 });
  assert.equal(EXIT.QUIET, 0, "flipping this makes a rate-limited gate look like a quiet queue");
  assert.notEqual(EXIT.CANNOT_ASK, EXIT.QUIET, "a refused read is never a quiet one");
  assert.notEqual(EXIT.PARTIAL, EXIT.QUIET, "a half-examined queue is never a quiet one");
  assert.notEqual(EXIT.PACED, EXIT.QUIET, "a queue whose lanes were skipped by pacing is never a quiet one either: they were NOT examined");
});

test("#2685: refusedReadCount counts nulls only -- an empty-but-successful read is not a refusal", () => {
  assert.equal(refusedReadCount([[], [], []]), 0, "three quiet lanes, none of them refused");
  assert.equal(refusedReadCount([null, [], null]), 2);
  assert.equal(refusedReadCount([]), 0);
});

test("#2685: sharedReadOutage trips at SHARED_OUTAGE_READS, not before", () => {
  assert.equal(SHARED_OUTAGE_READS, 2, "one lane's own trouble is not evidence of GitHub's -- a second, independent one is");
  assert.equal(sharedReadOutage(SHARED_OUTAGE_READS - 1), false, "one refused read is that read's own trouble");
  assert.equal(sharedReadOutage(SHARED_OUTAGE_READS), true, "a second refused read the SAME tick is the shared shape");
  assert.equal(sharedReadOutage(SHARED_OUTAGE_READS + 3), true);
});

test("#2685: markOutageReads leaves an ordinary tick's orders untouched", () => {
  const orders = [{ causeKey: "k1", session: "ceo", prompt: "p" }];
  assert.deepEqual(markOutageReads(orders, { outage: false }), orders);
  assert.equal(markOutageReads(orders, { outage: false }), orders, "the SAME array, not a copy -- nothing downstream sees a new shape");
});

test("#2685: markOutageReads tags every order alike, without disturbing what was already there", () => {
  const orders = [{ causeKey: "k1", session: "ceo", prompt: "p1" }, { causeKey: "k2", session: "ceo", prompt: "p2" }];
  assert.deepEqual(markOutageReads(orders, { outage: true }),
    [{ ...orders[0], outageNow: true }, { ...orders[1], outageNow: true }]);
});

/**
 * THE FIXTURE ITSELF: two DIFFERENT causes, on two DIFFERENT rows, both at the delivery cap in the SAME
 * run. `escalateStuck` and `stuckRowOf`'s own tests already prove ONE stuck cause labels ONE row; what
 * neither proved is what happens to TWO, when the reason they are both stuck is one shared connectivity
 * failure rather than two genuinely unrelated rows.
 */
const CAPPED_CAUSES = [
  { session: "ceo", causeKey: "ceo/lane-backlog-unpromoted/row-101", prompt: "row #101 is not promoted" },
  { session: "ceo", causeKey: "ceo/org-stalled/row-102", prompt: "row #102 is stalled" },
];

const bothAtCap = () => new Map(CAPPED_CAUSES.map((o) => [o.causeKey, MAX_DELIVERIES]));

test("#2685 BEFORE: two causes capped for a shared reason still escalate as two, absent an outage reading", () => {
  const { stuck, outaged } = deliver(CAPPED_CAUSES, { agents: [], roster: [] }, { counts: bothAtCap() });
  assert.equal(stuck.length, 2, "TODAY's shape: every capped cause is its own stuck entry");
  assert.deepEqual(outaged, [], "nothing here recognises them as sharing one cause");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, { run: noGh, log: () => {} });
  assert.deepEqual(labelled, [101, 102], "TWO rows labelled answer:ceo for what may be one shared outage");
  assert.deepEqual(world.rows.values().map((row) => row.labels).toArray(), [["answer:ceo"], ["answer:ceo"]]);
});

test("#2685 AFTER: work-gate's shared-outage reading collapses the SAME two causes to ONE signal", () => {
  const outageNow = sharedReadOutage(refusedReadCount([null, [], null, null]));
  assert.equal(outageNow, true, "three of four reads refused the same tick is GitHub's own outage, not one lane's");

  const { stuck, outaged } = deliver(markOutageReads(CAPPED_CAUSES, { outage: outageNow }), { agents: [], roster: [] }, { counts: bothAtCap() });
  assert.deepEqual(stuck, [], "NEITHER cause reaches escalateStuck's input -- the fix this row is about");
  assert.deepEqual(outaged, CAPPED_CAUSES.map((o) => o.causeKey), "named together, as ONE outage");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, { run: noGh, log: () => {} });
  assert.deepEqual(labelled, [], "ZERO rows labelled -- collapsed to one outage signal, not two stuck rows");
  assert.deepEqual(world.rows.values().map((row) => row.labels).toArray(), [[], []], "no label was even attempted for either row");
});
