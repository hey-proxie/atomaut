/** The work of one turn of the overlap search is bounded by counts of what it reads, not by a clock (HEY-716). */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { overlapHits } from "../board-view/file-holds/overlap-hold.ts";
import { claimOf, holderClaimOf } from "../board-view/file-holds/overlap-hold/claims.ts";
import { holdingRunsOf, isHolding, isSequenced } from "../board-view/file-holds/overlap-hold/holding-runs.ts";
import { reservedBy } from "../board-view/file-holds/overlap-reserve.ts";
import { waitersOn } from "../board-view/waits-on.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { overlapApiOf } from "./api.ts";
import type { Reads } from "./count.test.types.ts";
import { AGENTS_SHAPE, generatedQueue } from "./generated-board.test.support.ts";
import { TURN_READERS } from "./readers.ts";

const api = await overlapApiOf(join(import.meta.dirname, "..", "..", ".."));

const finishedOf = ({ entries }: Queue): Entry[] => entries.filter((entry) => entry.phase === "finished");

const turn = (queue: Queue): void => {
  for (const reader of TURN_READERS) reader.ask(api, queue);
};

/** The calls of `pullsOf` on the finished runs of `queue` in one turn, as reads of `opened`, which it alone reads, once a call. */
function pullReadsOfTurn(queue: Queue): number {
  const reads = readsOf(finishedOf(queue), "opened");
  turn(queue);
  return reads();
}

/** How often `field` of `entries` is read from now on. Not enumerable, so a copy of an entry does not count. */
function readsOf(entries: readonly Entry[], field: "opened" | "blockers" | "phase"): Reads {
  let reads = 0;
  for (const entry of entries) {
    const value: unknown = entry[field];
    Object.defineProperty(entry, field, { enumerable: false, get: () => { reads += 1; return value; } });
  }
  return () => reads;
}

const withFreePlaces = (queue: Queue): Queue => ({ ...queue, max: queue.entries.length });

test("one turn reads a finished run's pull requests at most 6 times for each entry", () => {
  for (const queue of [generatedQueue(), withFreePlaces(generatedQueue())]) {
    const reads = pullReadsOfTurn(queue);
    assert.ok(reads > 0 && reads <= 6 * queue.entries.length, `${reads} reads for ${queue.entries.length} entries`);
  }
});

test("each further queued run adds less than one walk of the entries", () => {
  const once = pullReadsOfTurn(generatedQueue());
  const twice = pullReadsOfTurn(generatedQueue({ ...AGENTS_SHAPE, queued: 2 * AGENTS_SHAPE.queued }));
  const added = (twice - once) / AGENTS_SHAPE.queued;
  assert.ok(added < AGENTS_SHAPE.finished, `${added} reads for each further queued run`);
});

test("a second turn over the same queue searches nothing again", () => {
  const queue = generatedQueue();
  const queued = queue.entries.filter((entry) => entry.phase === "queued");
  turn(queue);
  const first = queued.map((entry) => overlapHits(entry, queue.entries));
  turn(queue);
  for (const [at, entry] of queued.entries()) assert.equal(overlapHits(entry, queue.entries), first[at]);
});

test("each claim and each list of holders is worked out once", () => {
  const queue = generatedQueue();
  const queued = queue.entries.find((entry) => entry.phase === "queued") as Entry;
  const running = queue.entries.find((entry) => entry.phase === "running") as Entry;
  assert.equal(claimOf(queued), claimOf(queued));
  assert.equal(holderClaimOf(running), holderClaimOf(running));
  assert.equal(holdingRunsOf(queue.entries), holdingRunsOf(queue.entries));
});

test("whether a run holds, and what it is sequenced behind, is read from it once", () => {
  const queue = generatedQueue();
  const [one, other] = finishedOf(queue);
  const opened = readsOf([one], "opened");
  isHolding(one);
  const first = opened();
  isHolding(one);
  assert.equal(opened(), first);
  const blockers = readsOf([other], "blockers");
  isSequenced(one, other);
  const asked = blockers();
  isSequenced(one, other);
  assert.equal(blockers(), asked);
});

test("the reservations and the declared waits are gathered once for each list", () => {
  const queue = generatedQueue();
  const [first, second] = queue.entries.filter((entry) => entry.phase === "queued");
  reservedBy(first, queue.entries);
  waitersOn(first.ticket.key, queue.entries);
  const finished = finishedOf(queue);
  const phases = readsOf(finished, "phase");
  const blockers = readsOf(finished, "blockers");
  reservedBy(second, queue.entries);
  waitersOn(second.ticket.key, queue.entries);
  assert.deepEqual([phases(), blockers()], [0, 0]);
});

test("a new list of the same runs does not read their pull requests again for the declared waits", () => {
  const queue = generatedQueue();
  waitersOn("APP-1", queue.entries);
  const opened = readsOf(finishedOf(queue), "opened");
  waitersOn("APP-1", [...queue.entries]);
  assert.equal(opened(), 0);
});

test("a pass that takes no run checks every offer against the one list", () => {
  const generated = generatedQueue();
  const held = generated.entries.filter((entry) => entry.phase !== "queued" || (entry.projectRepo === "app" && entry.paths !== undefined && entry.reservedSince === undefined));
  const queue: Queue = { ...generated, entries: held, max: held.length };
  const finished = finishedOf(queue);
  const blockers = readsOf(finished, "blockers");
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 1 }), []);
  assert.ok(blockers() <= 2 * finished.length, `${blockers()} reads for ${finished.length} finished runs`);
});
