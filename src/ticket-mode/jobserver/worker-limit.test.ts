/** HEY-560: which runs are sized by their workers, and what a lowered booking keeps */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandKey, withPeak } from "../host-pressure/resource-use/peaks.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { isTakingLearntTotal, nextAllowed } from "./booking/booking.ts";
import { freeMemory, owingNoneTo } from "./booking/ledger.ts";
import { isSizedByWorkers } from "./booking/worker-memory.ts";
import { shortOfMemory } from "./budget.ts";
import { oneThatDoesNotFit } from "./desk/desk-whole.ts";
import type { Lease } from "./index.types.ts";
import { returnKept } from "./resizing/memory-return.ts";
import { wideSized } from "./resizing/wide.ts";

const PEAKS = withPeak({}, commandKey("sw"), { memoryBytes: 3 * GB, cores: 1, at: 0, jobs: 1 });

/** A lease of `memoryBytes`, with `over` for what else it has. */
const lease = (memoryBytes: number, over: Partial<Lease> = {}): Lease => ({ id: "1", unit: null, name: "sw", jobs: 1, memoryBytes, pid: 1, at: 0, baselineBytes: 0, ...over });

test("HEY-560: only a wide run that names no memory, and is neither single nor elastic, is sized by its workers", () => {
  const asks = [{}, { single: true }, { elastic: true }, { memoryBytes: GB }, { wide: false }].map((over) => isSizedByWorkers({ pid: 1, name: "sw", wide: true, ...over }));
  assert.deepEqual(asks, [true, false, false, false, false]);
});

test("HEY-560: a test run takes no learnt total, and its next try is sized by the workers it had and limited to that", () => {
  assert.equal(isTakingLearntTotal(PEAKS, { pid: 1, name: "sw", wide: true }), false);
  const wide = lease(4 * GB, { elastic: { startedJobs: 8, perJobBytes: GB / 2, most: 8, workers: 8 }, jobs: 8 });
  const next = nextAllowed(PEAKS, wide, hostSample({}));
  assert.deepEqual([next.nextBytes, next.isLimitBooked], [Math.ceil(3 * GB * 1.2) + (7 * GB) / 4, true]);
});

test("HEY-560: a parked run holds nothing back to grow into", () => {
  const sample = hostSample({ availableBytes: FLOOR + 10 * GB });
  const lowered = lease(GB, { startBytes: 4 * GB });
  const parked = { ...lowered, memoryBytes: 0, parked: { jobs: 1, memoryBytes: GB } };
  assert.deepEqual([freeMemory([lowered], sample), freeMemory([parked], sample)], [6 * GB, 10 * GB]);
});

test("HEY-560: while a booking is lowered the whole reserve is kept, on a host too short to leave half", () => {
  const sample = hostSample({ availableBytes: FLOOR + 3 * GB });
  const short = (ledger: Lease[], memoryBytes: number) => shortOfMemory({ jobs: 1, memoryBytes }, { ledger, sample, state: null, runCores: 0 });
  assert.equal(short([], 1.5 * GB), null, "with nothing lowered half of what is free may be leased");
  const lowered = lease(0, { startBytes: 0 });
  assert.notEqual(short([lowered], 1.5 * GB), null);
});

test("HEY-560: only the next try of a wide run is limited to what it books", () => {
  const next = nextAllowed(PEAKS, lease(4 * GB, { asked: 1 }), hostSample({}));
  assert.equal(next.isLimitBooked, undefined);
});

test("HEY-560: a test run given the one job that does not fit is still limited to what it books", () => {
  const look = { ledger: [], sample: hostSample({}), state: null, runCores: 0 };
  const budget = { jobs: 1, memoryBytes: GB, state: null, reason: "made up" };
  const given = oneThatDoesNotFit({ pid: 1, name: "sw", wide: true }, { peaks: PEAKS, budget, look, room: GB });
  assert.deepEqual([given.isLimitBooked, given.memoryBytes], [true, Math.ceil(3 * GB * 1.2)]);
});

test("HEY-560: a lease made again keeps what it booked before it came down", () => {
  assert.deepEqual(returnKept(lease(GB, { givesBack: true, startBytes: 4 * GB })), { givesBack: true, startBytes: 4 * GB });
});

test("HEY-560: on a busy host a test run is given no workers past what its share holds", () => {
  const sample = hostSample({ availableBytes: FLOOR + 10 * GB });
  const look = { ledger: [lease(0, { pid: 2 })], sample, state: { state: "busy" as const, why: "made up", quiet: 0 }, runCores: 0 };
  const waiter = { ask: { pid: 1, name: "sw", wide: true as const }, asker: { unit: null, pid: 1 }, reply: () => true, since: 0, service: null, patience: { from: 0, shortMs: 0 } };
  assert.equal(wideSized(waiter, look, PEAKS).workers, 2);
});

test("HEY-560: nothing is held to grow back for a lease counted as ended", () => {
  const sample = hostSample({ availableBytes: FLOOR + 10 * GB });
  const ledger = [lease(GB, { startBytes: 4 * GB })];
  const ended = owingNoneTo(ledger, () => true);
  assert.deepEqual([freeMemory(ledger, sample), freeMemory(ended, sample)], [6 * GB, 9 * GB]);
});
