/** HEY-528: a wide lease's memory never follows its cores, beside an elastic lease whose memory does */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { commandKey, withPeak } from "../../host-pressure/resource-use/peaks.ts";
import type { Peak, Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { FLOOR, GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import { nextAllowed } from "../booking/booking.ts";
import { lentBy, loansReturned, sizedJobs } from "../booking/ledger.ts";
import { asked, madeUpDesk, UNIT_B } from "../desk.test.support.ts";
import { noteStop } from "../desk/desk-stop.ts";
import type { Ask, Lease, ReadLook } from "../index.types.ts";
import { parkedLease } from "../waiting/parking.ts";
import { calledBack, calledBy, givingBackOf, givingBackWords } from "./called-back.ts";
import { couldHoldOf, owedJobs, resizedTo, shareNow } from "./elastic.ts";
import type { ElasticLease } from "./elastic.types.ts";
import { returnedMemory } from "./memory-return.ts";
import { isAnyShort, wideElastic, wideResized, wideSized } from "./wide.ts";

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
  assert.ok(present(short.most.get("elastic"), "the elastic lease's count in the short call") < 12);
  const cores = calledBack(look, [{ label: "round", jobs: 12, memoryBytes: 0 }]);
  assert.ok(present(cores.most.get("wide"), "the wide lease's count in the core call") < 4, JSON.stringify([...cores.most]));
});

test("HEY-528: a booking that follows its command is that of all the workers, whatever the wide lease holds", () => {
  const lease = leaseOf("wide", { jobs: 1, givesBack: true, scope: "s.scope", peakBytes: GB, stepAt: 0 });
  const [followed] = returnedMemory({ look: lookOf([lease]), now: 60_000 });
  assert.deepEqual([followed.memoryBytes, followed.allowedBytes], [4.75 * GB, 8 * GB]);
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
  assert.equal(desk.leases()[0].jobs, 4);
});

test("HEY-528: the next run of a wide lease's command is allowed the memory of all its workers, and an elastic one's is worked out over its jobs", () => {
  assert.equal(nextAllowed({}, leaseOf("wide", { jobs: 2 }), hostSample()).nextBytes, 8 * GB);
  const peaks = withPeak({}, commandKey("sw"), { memoryBytes: 3 * GB, cores: 4, at: 0 });
  assert.equal(nextAllowed(peaks, elasticOf({ name: "sw", jobs: 4 }), hostSample()).nextBytes, nextAllowed(peaks, elasticOf({ name: "sw", jobs: 4, asked: 4 }), hostSample()).nextBytes);
});

test("HEY-528: a loan given back leaves a lease at or under its start as it is", () => {
  const atStart = elasticOf({ jobs: 1, memoryBytes: 3 * GB });
  const under = elasticOf({ jobs: 0, memoryBytes: 2 * GB });
  assert.deepEqual(loansReturned([atStart, under]), [atStart, under]);
});

test("HEY-528: a long-waiting wide ask calls for what it is owed, not for its least", () => {
  const look = lookOf([leaseOf("wide", { jobs: 16, givesBack: true })], 30 * GB);
  const waiter = { ask: { pid: 5, name: "next", jobs: 8, minJobs: 1, wide: true }, asker: { pid: 5, unit: null }, since: 0 };
  const from = { rounds: [], waiters: [waiter] as never, now: 10 * 60_000, peaks: {} };
  const called = calledBy(look, { ...from, owedTo: () => ({ jobs: 5, memoryBytes: 0 }) });
  assert.equal(called.most.get("wide"), 9);
});

test("HEY-528: the line of a wide lease that gives back says it does so at the next look", () => {
  const look = lookOf([leaseOf("wide", { jobs: 16 })]);
  const called = calledBack(look, [{ label: "round", jobs: 4, memoryBytes: 0 }]);
  const [given] = givingBackOf(look.ledger, called, () => 10);
  assert.match(givingBackWords(given), /gives back 6 cores at the next look: round waits/);
});

test("HEY-528: beside an elastic lease, a wide one shares no core while an ask owed cores is short of memory", () => {
  const elastic = elasticOf({ jobs: 4 });
  const look = lookOf([leaseOf("wide", { jobs: 8 }), elastic]);
  const state = { lease: elastic, look, owed: 4, settled: true };
  const [short, free] = [shareNow({ ...state, isShortOfMemory: true }), shareNow(state)];
  assert.ok(short.jobs < free.jobs, `${short.jobs} and ${free.jobs}`);
});

test("HEY-528: a lease could hold no more than it has when no core is free", () => {
  const full = lookOf([leaseOf("other", { jobs: 20 })]);
  assert.equal(couldHoldOf(leaseOf("wide", { jobs: 4 }), full), 4);
});

test("HEY-528: what a wide ask's memory is returned by leaves its figure for each worker alone", () => {
  const lease = leaseOf("wide", { jobs: 2, memoryBytes: 8 * GB, givesBack: true, peakBytes: GB, scope: "s.scope", stepAt: 0 });
  const [after] = returnedMemory({ look: lookOf([lease]), now: 10 * 60_000 });
  assert.ok(after.memoryBytes < 8 * GB, "some went back");
  assert.deepEqual([after.jobs, after.elastic], [2, lease.elastic]);
});

/** The wide ask `ask` sized on an empty host by the `peaks`. */
const sized = (ask: Partial<Ask>, peaks: Peaks = {}) => wideSized({ ask: { pid: 9, name: "sw", wide: true, ...ask }, asker: { pid: 9, unit: null }, since: 0 } as never, lookOf([]), peaks);

test("HEY-528: a named total with no --jobs keeps all of it, and starts no more workers than it holds", () => {
  const whole = sized({ memoryBytes: 3 * GB });
  assert.deepEqual([whole.memoryBytes, present(whole.workers, "the worker count of the whole named total") >= whole.jobs], [3 * GB, true]);
  const peaks = withPeak({}, commandKey("sw"), { memoryBytes: 2 * GB, cores: 4, at: 0 });
  assert.ok(present(sized({ memoryBytes: 3 * GB }, peaks).workers, "the worker count of the sized total with peaks") <= Math.max(3, sized({ memoryBytes: 3 * GB }, peaks).jobs));
});

test("HEY-528: a learnt total with no --memory and no --jobs is kept whole, with half the host's cores as workers at least", () => {
  const peaks = withPeak({}, commandKey("sw"), { memoryBytes: 5 * GB, cores: 4, at: 0 });
  const wanted = sized({}, peaks);
  assert.ok(present(wanted.workers, "the worker count of the learnt total") >= 8 && wanted.memoryBytes >= 5 * GB && wanted.memoryBytes <= 7 * GB, JSON.stringify(wanted));
});

test("HEY-528: a wide lease keeps what one of its workers is booked, and is allowed", () => {
  const wanted = { jobs: 1, workers: 4, memoryBytes: 4 * GB, allowedBytes: 8 * GB };
  assert.deepEqual(wideElastic({}, { pid: 1, name: "sw" }, wanted), { startedJobs: 1, perJobBytes: GB, allowedPerJobBytes: 2 * GB, most: 4, workers: 4 });
  assert.deepEqual(wideElastic({}, { pid: 1, name: "sw", jobs: 4, memoryBytes: 4 * GB }, { jobs: 1, workers: 4, memoryBytes: 4 * GB }), { startedJobs: 1, perJobBytes: GB, most: 4, workers: 4 });
});

test("HEY-528: a named total larger than the free memory is not cut to it", () => {
  const ask = { pid: 9, name: "sw", wide: true, memoryBytes: 8 * GB };
  const waiter = { ask, asker: { pid: 9, unit: null }, since: 0 };
  const short = lookOf([leaseOf("other", { memoryBytes: GB })], 7 * GB);
  assert.equal(wideSized(waiter as never, short, {}).memoryBytes, 8 * GB);
});

test("HEY-528: a wide lease grows to its workers on a host whose memory is all booked", () => {
  const lease = leaseOf("wide", { jobs: 2 });
  const look = lookOf([lease, leaseOf("other", { jobs: 1, memoryBytes: 40 * GB, elastic: undefined })], 12 * GB);
  assert.equal(shareNow({ lease, look, owed: 0, settled: true }).jobs, 8);
});

test("HEY-528: an elastic lease's next run is still worked out as an elastic ask, a job at a time", () => {
  const peaks = withPeak({}, commandKey("sw"), { memoryBytes: 4 * GB, cores: 4, at: 0, jobs: 2 });
  const { nextBytes } = nextAllowed(peaks, elasticOf({ name: "sw", jobs: 4 }), hostSample());
  assert.ok(Math.abs(nextBytes - 4 * 2.4 * GB) < 10, `${nextBytes}`);
});

test("HEY-528: a named total starts the workers it holds though few cores are free", () => {
  const waiter = { ask: { pid: 9, name: "sw", wide: true, memoryBytes: 8 * GB }, asker: { pid: 9, unit: null }, since: 0 };
  const wanted = wideSized(waiter as never, lookOf([leaseOf("other", { jobs: 12 })]), {});
  assert.ok(wanted.jobs < 8 && present(wanted.workers, "the worker count of the learnt total") >= 8, JSON.stringify(wanted));
});

test("HEY-541: a wide lease is not raised to what it started with past the most it can use, and one whose most is its workers is resized as before", () => {
  const next = { share: 1, called: Infinity };
  const started = { startedJobs: 4, perJobBytes: GB, workers: 8 };
  assert.equal(wideResized(leaseOf("wide", { elastic: { ...started, most: 8 } }), next).jobs, 4);
  assert.equal(wideResized(leaseOf("wide", { elastic: { ...started, most: 2 } }), next).jobs, 2);
});

test("HEY-552: a wide run that memory holds one job of still starts 4 workers, with their memory booked, or its --jobs", () => {
  const asked = (ask: Partial<Ask>) => wideSized({ ask: { pid: 9, name: "sw", wide: true, ...ask }, asker: { pid: 9, unit: null }, since: 0 } as never, lookOf([], FLOOR + 7 * GB), threeForEach(ask.jobs));
  const one = asked({ jobs: 1 });
  const eight = asked({ jobs: 8, minJobs: 1 });
  assert.deepEqual([one.workers, eight.jobs, eight.workers, Math.round((eight.memoryBytes - one.memoryBytes) / (GB / 4))], [1, 1, 4, 3]);
  assert.equal(asked({ jobs: 2, minJobs: 1 }).workers, 2);
});

test("HEY-552: a run leased 1 core at its start, on a host that then has 11 free, holds 4 cores or more within a minute", () => {
  const { desk, world } = madeUpDesk();
  desk.hold({ pid: 2, name: "other", jobs: 13, memoryBytes: 1, at: 0 });
  const suite = asked(desk, { pid: 1, name: "suite", wide: true, jobs: 8, minJobs: 1, scope: "agent-org-run-HEY_1-cmd-1.scope" });
  const answer = present(suite.answers[0], "the desk's answer to the suite");
  assert.ok(answer.ok, JSON.stringify(answer));
  const workers = present(answer.lease.elastic?.workers, "the workers of the suite's lease");
  assert.deepEqual([answer.lease.jobs, workers >= 4], [1, true]);
  world.dead.add(2);
  desk.sweep();
  world.now += 60_000;
  desk.sweep();
  assert.ok(present(desk.leases().find((lease) => lease.pid === 1), "the suite's lease").jobs >= 4, JSON.stringify(desk.leases()));
});

test("HEY-552: a run stopped for memory is learnt over the jobs its memory was sized for, not the workers added to them", () => {
  const added: Lease = leaseOf("wide", { jobs: 1, mostJobs: 4, elastic: { startedJobs: 1, perJobBytes: GB, most: 4, workers: 4, added: 3 } });
  const learnt: number[] = [];
  const seams = { now: () => 1000, peaks: () => ({}), look: () => lookOf([added]), learn: (_keys: unknown, peak: Peak) => { learnt.push(present(peak.jobs, "the jobs of the peak")); }, stopped: () => {} };
  noteStop(seams as never, added, 4 * GB);
  assert.deepEqual(learnt, [1]);
});

test("HEY-552: no worker is added to a wide run that names its memory", () => {
  const wanted = sized({ jobs: 8, minJobs: 1, memoryBytes: GB });
  assert.deepEqual([wanted.added, wanted.memoryBytes], [undefined, GB]);
});


/** A history that says no jobs, of a total that is 3 GB for each of `jobs`: one a test run is not sized by its workers with (HEY-560). */
const threeForEach = (jobs = 8): Peaks => withPeak({}, commandKey("sw"), { memoryBytes: 3 * GB * jobs, cores: 1, at: 0 });

/** The wide ask of 8 jobs that may start on 1, for a command measured at 3 GB a job, with `over`, sized with `room` GB above the floor. */
const shortOfMemory = (room: number, over: Partial<Ask> = {}) => {
  const peaks = threeForEach(over.jobs);
  return wideSized({ ask: { pid: 9, name: "sw", wide: true, jobs: 8, minJobs: 1, ...over }, asker: { pid: 9, unit: null }, since: 0 } as never, lookOf([], FLOOR + room * GB), peaks);
};

test("HEY-552: added workers are booked and allowed a quarter gigabyte each, and each worker is allowed its share of that", () => {
  const without = shortOfMemory(7, { jobs: 1 });
  const wanted = shortOfMemory(7);
  const extra = 0.75 * GB;
  assert.deepEqual([wanted.added, wanted.memoryBytes, wanted.allowedBytes], [3, without.memoryBytes + extra, (without.allowedBytes ?? without.memoryBytes) + extra]);
  const elastic = wideElastic({}, { pid: 9, name: "sw", jobs: 8, minJobs: 1 }, { ...wanted, workers: 4 });
  assert.deepEqual([elastic.added, elastic.allowedPerJobBytes ?? elastic.perJobBytes], [3, present(wanted.allowedBytes, "the allowed memory") / 4]);
});

test("HEY-552: only as many workers are added as the free memory holds, and none when it holds none", () => {
  assert.deepEqual([5.7, 6, 6.2, 7].map((room) => shortOfMemory(room).added), [undefined, 1, 2, 3]);
});

test("HEY-552: a run that names its memory and is cut to fewer than 4 jobs is given no added worker, though memory would hold one", () => {
  const wanted = shortOfMemory(7, { memoryBytes: 16 * GB });
  assert.deepEqual([present(wanted.workers, "the workers of the run") < 4, wanted.added], [true, undefined], JSON.stringify(wanted));
});

test("HEY-552: the jobs a lease's memory was sized for leave out the workers added to it, and so does its next run", () => {
  const elastic = { startedJobs: 1, perJobBytes: GB, most: 4, workers: 4, added: 3 };
  const jobs = [leaseOf("fixed", { jobs: 3, mostJobs: undefined, elastic: undefined }), leaseOf("parked", { jobs: 0, mostJobs: undefined, elastic: undefined, parked: { jobs: 2, memoryBytes: GB } }), leaseOf("wide", { jobs: 1, mostJobs: 4, elastic })].map(sizedJobs);
  assert.deepEqual(jobs, [3, 2, 1]);
  const peaks = withPeak({}, commandKey("wide"), { memoryBytes: 2 * GB, cores: 1, at: 0, jobs: 1 });
  assert.equal(nextAllowed(peaks, leaseOf("wide", { jobs: 1, mostJobs: 4, elastic }), lookOf([]).sample as never).nextBytes, Math.ceil(2 * GB * 1.2));
});

test("HEY-552: the lease the desk makes for a run short of memory keeps how many workers were added", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = threeForEach();
  world.sample = hostSample({ availableBytes: FLOOR + 7 * GB });
  const suite = asked(desk, { pid: 1, name: "sw", wide: true, jobs: 8, minJobs: 1 });
  const answer = present(suite.answers[0], "the desk's answer to the suite");
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.equal(answer.lease.elastic?.added, 3);
});

test("HEY-658: a claim booked under its limit is short of memory until what it could grow back is free or held", () => {
  const claim = { jobs: 1, memoryBytes: 3 * GB, allowedBytes: 10 * GB, isLimitBooked: true as const };
  const sample = hostSample({ availableBytes: FLOOR + 13 * GB });
  const held = { ...leaseOf("held"), memoryBytes: 0, startBytes: 7 * GB };
  const isShort = (ledger: Lease[]): boolean => isAnyShort([claim], { sample, state: null, ledger, runCores: 0 });
  assert.deepEqual([isShort([]), isShort([held])], [false, false]);
  const larger = { ...claim, allowedBytes: 20 * GB };
  assert.equal(isAnyShort([larger], { sample, state: null, ledger: [], runCores: 0 }), true);
});

test("HEY-658: two waiting claims are owed their jobs where what they could grow back is free once", () => {
  const claim = { jobs: 1, memoryBytes: 3 * GB, allowedBytes: 10 * GB, isLimitBooked: true as const };
  const sample = hostSample({ availableBytes: FLOOR + 16 * GB });
  assert.equal(owedJobs([claim, claim], { sample, state: null, ledger: [], runCores: 0 }), 2);
});
