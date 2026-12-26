/**
 * The stall release's second reading through the tick: a delivered nudge, the untold release at 2N, a move after a nudge, and the blocked and merged releases.
 */
import { afterEach, test } from "node:test";




import assert from "node:assert/strict";
import { STALL_INTERVAL_MS, STALL_UNTOLD_RELEASE_MS } from "../../claim-stall/stall-causes-and-claim-readings.ts";




import { nextStallState } from "../../claims/claim-stall.ts";




import { StallMemory } from "../../claim-stall/stall-memory.test.support.ts";




import { forgetActivation } from "../../plugins/active.ts";




import { BRANCH, MIN, NOW, N_MIN, ago, claim, iso, nudgeDelivered, row, said, tickWith } from "./claim-stalled-fixture.ts";
import type { Facts } from "./claim-stalled-fixture.types.ts";
import type { NudgeMemoryEntry } from "./release-ticks.types.ts";




afterEach(() => forgetActivation());

test("#2470 a second reading with nothing moved RELEASES -- N after the nudge was DELIVERED; with something moved it does NOT", () => {
  const comments = [claim(N_MIN * 3)];
  const first = tickWith({ commit: null }, comments);
  const { memory } = first;
  assert.equal(first.orders.length, 1, "first reading: the nudge");
  assert.deepEqual(Object.keys(memory), ["2407"], "and it is WRITTEN DOWN, or a released row would carry no memory of it");
  const nudgedAt = (memory["2407"] as NudgeMemoryEntry).nudgedAt;

  for (const minutes of [5, 30, 90]) {
    const offered = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + minutes * MIN });
    assert.deepEqual(offered.orders.map((o) => o.causeKey), [first.orders[0].causeKey], `still offered ${minutes} minutes on, byte-identical so it is one delivery`);
  }

  const delivered = nudgeDelivered(nudgedAt, NOW + 5 * MIN);
  assert.deepEqual(tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + 6 * MIN, ledger: delivered }).orders, [], "delivered: silence");
  const justShort = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + 5 * MIN + STALL_INTERVAL_MS - MIN, ledger: delivered });
  assert.deepEqual(justShort.orders, [], "N after the NUDGE is not N after it was TOLD");
  const later = NOW + 5 * MIN + STALL_INTERVAL_MS;
  const second = tickWith({ commit: null }, comments, { memory: { ...memory }, now: later, ledger: delivered });
  assert.equal(second.orders.length, 1);
  assert.equal(second.orders[0].release!.why, "stalled");
  assert.equal(second.orders[0].release!.row, 2407);
  assert.equal(second.orders[0].release!.session, "worker-7");

  const moved = tickWith({ commit: 60 }, comments, { memory: { ...memory }, now: later, ledger: delivered });
  assert.deepEqual(moved.orders.filter((o) => o.release), [], "a move after the nudge is not 'nothing moved'");
  assert.deepEqual(Object.keys(moved.memory), [], "and the row's nudge is FORGOTTEN, so a second stall is a first reading and not last week's release");
});

test("#2470 a nudge that NEVER reached its holder (busy, out of allowance, gone) releases at 2N from the nudge, and never at N", () => {
  const memory = { "2407": { session: "worker-7", nudgedAt: NOW } };
  const comments = [claim(N_MIN * 5)];
  const atN = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + STALL_INTERVAL_MS + MIN });
  assert.equal(atN.orders.filter((o) => o.release).length, 0, "N after an UNDELIVERED nudge: the holder has not been told, so it is not released");
  assert.equal(atN.orders.length, 1, "and the nudge is still being offered");
  const atTwoN = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + STALL_UNTOLD_RELEASE_MS });
  assert.equal(atTwoN.orders.filter((o) => o.release).length, 1, "2N: a holder that cannot be told for that long is not working on the row either -- the work is kept");
  assert.equal(STALL_UNTOLD_RELEASE_MS, 2 * STALL_INTERVAL_MS);
});

test("#2470 a move just AFTER the nudge, then quiet again for N, is a NEW first reading (a nudge), never a release on the old nudge", () => {
  const memory = { "2407": { session: "worker-7", nudgedAt: NOW } };
  const later = NOW + STALL_INTERVAL_MS + 5 * MIN;
  const oneMinuteAfterTheNudge = (later - (NOW + MIN)) / MIN;
  const got = tickWith({ commit: oneMinuteAfterTheNudge }, [claim(N_MIN * 4)], { memory: { ...memory }, now: later, ledger: nudgeDelivered(NOW, NOW + MIN) });
  assert.deepEqual(got.orders.filter((o) => o.release), [], "something moved after the nudge: the old nudge is not a first half of anything");
  assert.equal(got.orders.length, 1, "and the row IS stalled again, so it is nudged afresh");
  assert.match(got.orders[0].causeKey, new RegExp(`nudge-${later}$`), "with a NEW key, one per stall episode");
  const control = tickWith({ commit: null }, [claim(N_MIN * 4)], { memory: { ...memory }, now: later, ledger: nudgeDelivered(NOW, NOW + MIN) });
  assert.equal(control.orders.filter((o) => o.release).length, 1, "CONTROL: with no move after the nudge (and the nudge delivered) it IS the second reading");
});

test("#2470 a comment or a changed file after the nudge also cancels the release, and a nudge from a DIFFERENT holder is not this holder's", () => {
  const memory = { "2407": { session: "worker-7", nudgedAt: NOW } };
  const later = NOW + STALL_INTERVAL_MS + MIN;
  const base = [claim(N_MIN * 3)];
  const ledger = nudgeDelivered(NOW, NOW + MIN);
  assert.equal(tickWith({ commit: null }, base, { memory: { ...memory }, now: later, ledger }).orders.filter((o) => o.release).length, 1, "control");
  assert.equal(tickWith({ commit: null }, [...base, said({ minutesAgo: 90, author: "a11ign-ai-workers", body: "still on it", ref: later })], { memory: { ...memory }, now: later, ledger }).orders.length, 0, "a comment");
  assert.equal(tickWith({ dirty: [{ file: "a.mjs", ago: 90 }] }, base, { memory: { ...memory }, now: later, ledger }).orders.length, 0, "a file");
  const other = { "2407": { session: "worker-9", nudgedAt: NOW } };
  const fresh = tickWith({ commit: null }, base, { memory: { ...other }, now: later, ledger });
  assert.equal(fresh.orders.filter((o) => o.release).length, 0, "another session's nudge on the row is not this one's second reading");
  assert.equal(fresh.orders.length, 1, "it is a FIRST reading: a nudge");
});

test("#2470 a stall release that was not PERFORMED is emitted again as a release, never as a fresh first reading", () => {
  const memory = new StallMemory({ "2407": { session: "worker-7", nudgedAt: ago(130) } });
  const comments = [claim(N_MIN * 3)];
  const ledger = nudgeDelivered(ago(130), ago(125));
  const first = tickWith({ commit: null }, comments, { memory, ledger });
  assert.equal(first.orders[0].release!.why, "stalled");
  assert.deepEqual(Object.keys(memory.read()), ["2407"], "the nudge memory SURVIVES the release order: wake may fail to perform it");
  const second = tickWith({ commit: null }, comments, { memory, now: NOW + 2 * MIN, ledger });
  assert.equal(second.orders.length, 1);
  assert.equal(second.orders[0].release!.why, "stalled", "the retry is a release again, not a nudge and another two hours");
  const gone = tickWith({ commit: null }, comments, { memory, now: NOW + 4 * MIN, rows: [], ledger });
  assert.deepEqual([gone.orders, Object.keys(memory.read())], [[], []]);
});

const factsOfRow = (n: number) => ({ row: n, session: "worker-7" }) as unknown as Facts;

test("#2470 the nudge memory is dropped for a row that is no longer claimed, released or moving -- and only a NUDGE writes it", () => {
  const before = { "1": { session: "worker-7", nudgedAt: 5 }, "2": { session: "worker-7", nudgedAt: 6 } };
  const after = nextStallState(before, [
    { facts: factsOfRow(1), reading: { kind: "moving", lastMoveAt: 1 } },
    { facts: factsOfRow(2), reading: { kind: "nudged", nudgedAt: 6, deliveredAt: null, lastMoveAt: 1 } },
    { facts: factsOfRow(3), reading: { kind: "nudge", lastMoveAt: 1, idleMs: 1 } },
  ], 99);
  assert.deepEqual(after, { "2": { session: "worker-7", nudgedAt: 6 }, "3": { session: "worker-7", nudgedAt: 99 } });
  assert.equal(nextStallState({}, [{ facts: factsOfRow(1), reading: { kind: "moving", lastMoveAt: 1 } }], 9).constructor, Object);
});

test("#2470 (11f) the no-progress clock starts no earlier than the restart: a session the outage silenced is not nudged, and not released", () => {
  const old = [claim(N_MIN * 4)];
  assert.equal(tickWith({ commit: null }, old).orders.length, 1, "control: with no restart in view the row IS nudged");
  const restarted = tickWith({ commit: null }, old, { restartAt: ago(10) });
  assert.deepEqual(restarted.orders, [], "10 minutes after the restart there is nothing to nudge: the gate itself caused the silence");
  const memory = { "2407": { session: "worker-7", nudgedAt: ago(N_MIN * 2) } };
  const afterRestart = tickWith({ commit: null }, old, { memory: { ...memory }, restartAt: ago(30) });
  assert.deepEqual(afterRestart.orders.filter((o) => o.release), [], "released 0 times inside the first N minutes after the restart");
  const wellAfter = tickWith({ commit: null }, old, { memory: { ...memory }, restartAt: ago(N_MIN + 5) });
  assert.equal(wellAfter.orders.length, 1, "and N minutes after the restart with nothing moved it is a first reading again (a nudge), never a release on the old nudge");
  assert.equal(wellAfter.orders.some((o) => o.release), false);
});

test("#2470 (8) a claim whose row has an OPEN blockedBy edge and whose holder holds nothing is released at once, naming the edge", () => {
  const blocked = tickWith({ commit: null, refExists: false, worktreeExists: false }, [claim(20)], { blockedBy: [2258] });
  assert.equal(blocked.orders.length, 1);
  assert.equal(blocked.orders[0].release!.why, "blocked");
  assert.deepEqual(blocked.orders[0].release!.edges, [2258]);
  assert.match(blocked.orders[0].prompt, /blocked by #2258/);
});

test("#2470 (8) POSITIVE CONTROLS: the same row with UNPUSHED work, with a DIRTY tree, or with an unreadable one is NOT released", () => {
  const rowFields = { blockedBy: [2258] };
  assert.equal(tickWith({ unpushed: 2 }, [claim(20)], rowFields).orders.length, 0, "unpushed commits");
  assert.equal(tickWith({ dirty: [{ file: "a.mjs", ago: 3000 }] }, [claim(20)], rowFields).orders.length, 0, "a dirty file");
  assert.equal(tickWith({ broken: 128 }, [claim(20)], rowFields).orders.length, 0, "git that will not answer");
  assert.equal(tickWith({}, [claim(20)], rowFields).orders.length, 1, "control: a clean, pushed tree IS released");
});

test("#2470 (8) a row whose edge has CLEARED is not a candidate, and a holder BUSY elsewhere is still released from THIS row", () => {
  const closed = row(2407, { labels: ["in-progress", "session:worker-7"], extra: { blockedBy: { nodes: [{ number: 2258, state: "CLOSED" }] } } });
  assert.deepEqual(tickWith({}, [claim(20)], { rows: [closed] }).orders, [], "a closed edge is no edge, and the row is 20 minutes old");
  const busy = tickWith({}, [claim(20)], { blockedBy: [2258], rows: [row(2407), row(2600, { labels: ["in-progress", "session:worker-7"] })] });
  assert.equal(busy.orders.filter((o) => o.release?.row === 2407).length, 1, "the signal is the row, as everywhere in this row");
});

test("#2470 (10) a MERGED `Closes: none` pull request on the claimed branch releases the claim and asks product-manager", () => {
  const merged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].release!.why, "merged");
  assert.equal(orders[0].release!.answer, "product-manager", "the gate sets the answer at the merge, not by hand");
  assert.equal(orders[0].release!.mergedPr, 2497);
});

test("#2470 (10) POSITIVE CONTROLS: a second open PR, unpushed work, a PR merged BEFORE the claim, or a different branch's do not release", () => {
  const merged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  assert.equal(tickWith({}, [claim(600)], { merged, prs: [{ number: 9, headRefName: `${BRANCH}b-2407` }] }).orders.length, 0, "a second open PR for the row");
  assert.equal(tickWith({ unpushed: 1 }, [claim(600)], { merged }).orders.filter((o) => o.release).length, 0, "unpushed work");
  const mergedBeforeClaim = [{ ...merged[0], mergedAt: iso(ago(700)) }];
  assert.equal(tickWith({}, [claim(600)], { merged: mergedBeforeClaim }).orders.filter((o) => o.release).length, 0, "merged before this claim");
  assert.equal(tickWith({}, [claim(600)], { merged: [{ ...merged[0], headRefName: "agent/other-1" }] }).orders.filter((o) => o.release).length, 0, "another branch's PR");
  assert.equal(tickWith({}, [claim(600)], { merged }).orders.filter((o) => o.release).length, 1, "control: the same fixture, clean, IS released");
});
