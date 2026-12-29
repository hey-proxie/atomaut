/** HEY-560: which runs are sized by their workers, and what a lowered booking keeps */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandKey, withPeak } from "../host-pressure/peaks.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { isTakingLearntTotal, nextAllowed } from "./booking.ts";
import { shortOfMemory } from "./budget.ts";
import type { Lease } from "./index.types.ts";
import { freeMemory } from "./ledger.ts";
import { returnKept } from "./memory-return.ts";
import { isSizedByWorkers } from "./worker-memory.ts";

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
  const sample = hostSample({ availableBytes: FLOOR + 4 * GB });
  const short = (ledger: Lease[]) => shortOfMemory({ jobs: 1, memoryBytes: 2 * GB }, { ledger, sample, state: null, runCores: 0 });
  assert.equal(short([]), null);
  const lowered = lease(GB, { startBytes: 1.5 * GB });
  assert.notEqual(short([lowered]), null);
});

test("HEY-560: a lease made again keeps what it booked before it came down", () => {
  assert.deepEqual(returnKept(lease(GB, { givesBack: true, startBytes: 4 * GB })), { givesBack: true, startBytes: 4 * GB });
});
