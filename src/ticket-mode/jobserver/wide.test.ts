/** HEY-528: a wide lease's memory never follows its cores, beside an elastic lease whose memory does */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { nextAllowed } from "./booking.ts";
import { calledBack } from "./called-back.ts";
import { asked, madeUpDesk, UNIT_B } from "./desk.test.support.ts";
import { couldHoldOf, resizedTo } from "./elastic.ts";
import type { ElasticLease } from "./elastic.types.ts";
import type { Lease, ReadLook } from "./index.types.ts";
import { lentBy, loansReturned } from "./ledger.ts";
import { returnedMemory } from "./memory-return.ts";
import { parkedLease } from "./parking.ts";

/** A lease of 4 cores, grown from 1, named by its `id`, whose 8 workers or 4 items take its memory, with `over` in place of what it names: a wide one. */
const leaseOf = (id: string, over: Partial<Lease> = {}): ElasticLease => ({
  id, unit: `agent-org-run-${id}`, name: id, jobs: 4, memoryBytes: 8 * GB, pid: 1, at: 0, baselineBytes: 0, mostJobs: 8, elastic: { startedJobs: 1, perJobBytes: GB, least: 1, most: 8, workers: 8 }, ...over,
});

/** As {@link leaseOf}, but an elastic lease of 4 items named `elastic`, with `over`. */
const elasticOf = (over: Partial<Lease> = {}): ElasticLease => leaseOf("elastic", { memoryBytes: 4 * GB, mostJobs: 4, elastic: { startedJobs: 1, perJobBytes: GB, least: 1 }, ...over });

const lookOf = (ledger: Lease[], availableBytes = 30 * GB): ReadLook => ({ sample: hostSample({ availableBytes }), state: { state: "calm", why: "", quiet: 0 }, ledger, runCores: 0 });

test("HEY-528: resizing a wide lease changes its jobs only", () => {
  const resized = resizedTo(leaseOf("wide"), 2);
  assert.deepEqual([resized.jobs, resized.memoryBytes, resized.mostJobs], [2, 8 * GB, 8]);
  assert.equal(resizedTo(elasticOf(), 2).memoryBytes, 2 * GB);
});

test("HEY-528: a wide lease could hold its workers whatever memory is free", () => {
  const full = lookOf([], 8 * GB);
  assert.equal(couldHoldOf(leaseOf("wide"), full), 8);
  const none = lookOf([leaseOf("other")], 8 * GB);
  assert.equal(couldHoldOf(leaseOf("wide"), none), 8, "with no memory free at all");
});

test("HEY-528: a wide lease lends cores and no memory, and keeps its memory once its loan is back", () => {
  const ledger = [leaseOf("wide"), elasticOf()];
  assert.deepEqual(lentBy(ledger), { jobs: 6, memoryBytes: 3 * GB, leastPerJobBytes: GB });
  assert.deepEqual(loansReturned(ledger).map(({ jobs, memoryBytes }) => [jobs, memoryBytes]), [[1, 8 * GB], [1, GB]]);
});

test("HEY-528: a caller short of memory takes no core from a wide lease, and one short of cores does", () => {
  const look = lookOf([leaseOf("wide"), elasticOf({ jobs: 12, memoryBytes: 12 * GB })], 20 * GB);
  const short = calledBack(look, [{ label: "reading", jobs: 1, memoryBytes: 8 * GB }]);
  assert.equal(short.most.get("wide"), 4);
  assert.ok(short.most.get("elastic")! < 12);
  const cores = calledBack(look, [{ label: "round", jobs: 12, memoryBytes: 0 }]);
  assert.ok(cores.most.get("wide")! < 4, JSON.stringify([...cores.most]));
});

test("HEY-528: a booking that follows its command is that of all the workers, whatever the wide lease holds", () => {
  const lease = leaseOf("wide", { jobs: 1, givesBack: true, scope: "s.scope", peakBytes: GB, stepAt: 0 });
  const [followed] = returnedMemory({ look: lookOf([lease]), now: 60_000 });
  assert.deepEqual([followed!.memoryBytes, followed!.allowedBytes], [4.75 * GB, 8 * GB]);
});

test("HEY-528: a wide command stopped for memory is asked for again as its workers, not as an elastic one", () => {
  const peaks = {};
  const next = nextAllowed(peaks, leaseOf("wide", { jobs: 1, asked: 8 }), hostSample());
  assert.equal(next.nextBytes, 8 * GB);
});

test("HEY-528: a grown wide lease that is parked remembers the cores it started with, and all of its memory", () => {
  assert.deepEqual(parkedLease(leaseOf("wide")).parked, { jobs: 1, memoryBytes: 8 * GB });
  assert.deepEqual(parkedLease(elasticOf()).parked, { jobs: 4, memoryBytes: 4 * GB });
});

test("HEY-528: an ask short of memory gets the elastic lease's memory, and takes no core from the wide one", () => {
  const { desk, world } = madeUpDesk();
  world.units[3] = UNIT_B;
  desk.hold({ pid: 1, name: "wide", jobs: 4, memoryBytes: 8 * GB, at: 0, elastic: { startedJobs: 1, perJobBytes: GB, most: 8, workers: 8 } });
  desk.hold({ pid: 2, name: "elastic", jobs: 4, memoryBytes: 8 * GB, at: 1, elastic: { startedJobs: 1, perJobBytes: 2 * GB } });
  world.sample = hostSample({ availableBytes: 24 * GB });
  asked(desk, { pid: 3, name: "reading", jobs: 1, memoryBytes: 10 * GB, wait: true });
  desk.sweep();
  assert.equal(desk.leases()[0]!.jobs, 4);
});
