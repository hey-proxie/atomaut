/** HEY-560: a test run is booked at a base and so much a worker, by what runs of that size were measured to use */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { commandKey, withPeak } from "../../host-pressure/resource-use/peaks.ts";
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { FLOOR, GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";
import type { Ask, Lease } from "../index.types.ts";
import { nextAllowed } from "./booking.ts";

/** A history of `sw` with one peak for each pair of `kept`, its gigabytes and its jobs; 0 jobs for one that says none. */
function history(...kept: [number, number][]): Peaks {
  let peaks: Peaks = {};
  for (const [gigabytes, jobs] of kept) peaks = withPeak(peaks, commandKey("sw"), { memoryBytes: gigabytes * GB, cores: 1, at: 0, ...(jobs > 0 && { jobs }) });
  return peaks;
}

/** The lease of the test run `ask` of the `peaks`, on a host of 16 cores with `room` GB above its floor. */
function leased(peaks: Peaks, ask: Partial<Ask> = {}, room = 24): Lease {
  const { desk, world } = madeUpDesk();
  world.peaks = peaks;
  world.sample = hostSample({ availableBytes: FLOOR + room * GB });
  const answer = present(asked(desk, { pid: 1, name: "sw", wide: true, ...ask }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
}

const workers = (lease: Lease): number => present(lease.elastic?.workers, "the workers of the lease");
const tenths = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

test("HEY-560: the same run books less with one worker than with eight", () => {
  const peaks = history([3, 1]);
  const [one, eight] = [leased(peaks, {}, 5.7), leased(peaks, { jobs: 8, minJobs: 1 })];
  assert.deepEqual([workers(one), workers(eight)], [1, 8]);
  assert.ok(one.memoryBytes < eight.memoryBytes, `${tenths(one.memoryBytes)} and ${tenths(eight.memoryBytes)}`);
});

test("HEY-560: eight workers with a history of one book the peak and seven workers more, not eight times the peak", () => {
  const lease = leased(history([3.5, 1]), { jobs: 8, minJobs: 1 });
  assert.equal(workers(lease), 8);
  assert.equal(tenths(lease.memoryBytes), 6);
});

test("HEY-560: fewer workers than a peak had are booked that peak as it is, never less by a guess", () => {
  const lease = leased(history([3, 8]), { jobs: 1 });
  assert.equal(tenths(lease.memoryBytes), 3.6);
});

test("HEY-560: every kept peak counts, one alone is enough, and no booking is under 2 GB", () => {
  const quick: [number, number] = [0.02, 1];
  const mixed = history([4, 1], quick, quick, quick, quick, quick);
  const one = leased(mixed, { jobs: 1 });
  assert.equal(tenths(one.memoryBytes), 4.8);
  const tiny = history(quick);
  const least = leased(tiny, { jobs: 1 });
  assert.equal(tenths(least.memoryBytes), 2);
});

test("HEY-560: a test run's limit is what it books: allowed no more, marked for a scope with no headroom, and each worker its share", () => {
  const lease = leased(history([3.5, 1]), { jobs: 8, minJobs: 1 });
  assert.deepEqual([lease.allowedBytes, lease.isLimitBooked, lease.elastic?.allowedPerJobBytes], [undefined, true, undefined]);
  assert.equal(lease.elastic?.perJobBytes, lease.memoryBytes / 8);
});

test("HEY-560: a run that is not a test run, one that names its memory and one with no jobs in its history are booked as before", () => {
  const peaks = history([3, 1]);
  const plain = leased(peaks, { wide: false, jobs: 4 });
  assert.deepEqual([tenths(plain.memoryBytes), plain.isLimitBooked], [14.4, undefined]);
  const named = leased(peaks, { jobs: 4, memoryBytes: 4 * GB });
  assert.deepEqual([named.memoryBytes, named.isLimitBooked], [4 * GB, undefined]);
  const totals = leased(history([3, 0]));
  assert.deepEqual([tenths(totals.memoryBytes), totals.isLimitBooked], [3.6, undefined]);
  assert.equal(leased({}, { jobs: 4 }).isLimitBooked, undefined);
});

test("HEY-560: the one worker that no room holds is allowed what it books, held to what the host could give", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = history([40, 1]);
  world.sample = hostSample({ availableBytes: FLOOR + 28 * GB });
  const answer = present(asked(desk, { pid: 1, name: "sw", wide: true }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.deepEqual([tenths(answer.lease.memoryBytes), answer.lease.allowedBytes], [26, undefined]);
});

test("HEY-560: what a stopped test run is told its next one is given is what that one is given", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = history([3, 1]);
  const ask = { pid: 1, name: "sw", wide: true, jobs: 8, minJobs: 1, scope: "agent-org-run-HEY_1-cmd-1.scope" };
  const first = present(asked(desk, ask).answers[0], "the desk's answer");
  assert.ok(first.ok);
  const told = desk.stopped({ pid: 1, scope: ask.scope, peakBytes: first.lease.memoryBytes, capBytes: first.lease.memoryBytes });
  assert.ok(told.ok);
  assert.equal(told.nextBytes, Math.ceil(first.lease.memoryBytes * 1.2));
  desk.release(first.lease.id);
  const next = present(asked(desk, ask).answers[0], "the desk's next answer");
  assert.ok(next.ok);
  assert.equal(next.lease.memoryBytes, told.nextBytes);
  assert.equal(nextAllowed(world.peaks, next.lease, world.sample as never).nextBytes, told.nextBytes);
});

test("HEY-560: a test run that the free memory does not hold waits, and is not started under a smaller limit", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = history([8, 1]);
  world.sample = hostSample({ availableBytes: FLOOR + 8 * GB });
  const answers = asked(desk, { pid: 1, name: "sw", wide: true, wait: true }).answers;
  assert.match(JSON.stringify(answers), /waits for memory: needs about 9\.6 GB/);
});

test("HEY-560: a test run with no history that is stopped is told the next one is stopped past what it is given", () => {
  const { desk } = madeUpDesk();
  const ask = { pid: 1, name: "sw", wide: true, jobs: 2, scope: "agent-org-run-HEY_1-cmd-1.scope" };
  const first = present(asked(desk, ask).answers[0], "the desk's answer");
  assert.ok(first.ok);
  assert.equal(first.lease.isLimitBooked, undefined);
  const told = desk.stopped({ pid: 1, scope: ask.scope, peakBytes: 4 * GB, capBytes: 4 * GB });
  assert.ok(told.ok);
  assert.equal(told.isLimitBooked, true);
});

test("HEY-560: a suite's test run raised to its least cores is booked, and limited, for that many workers", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = history([3, 1]);
  const answer = present(asked(desk, { pid: 1, name: "sw", wide: true, suite: true, jobs: 1 }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  const lease = leased(history([3, 1]), { suite: true });
  assert.deepEqual([tenths(answer.lease.memoryBytes), answer.lease.isLimitBooked, lease.isLimitBooked], [3.6, true, true]);
  assert.equal(tenths(lease.memoryBytes), tenths(3 * GB * 1.2 + (workers(lease) - 1) * GB / 4));
});

/** The lease of a test run of 13 workers of the `peaks`, on a host of 24 cores. */
function leasedFor13(peaks: Peaks): Lease {
  const { desk, world } = madeUpDesk();
  world.peaks = peaks;
  world.sample = hostSample({ cores: 24 });
  const answer = present(asked(desk, { pid: 1, name: "sw", wide: true, jobs: 13, minJobs: 13 }).answers[0], "the desk's answer");
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
}

const OF_SIZE: [number, number][] = [[4.6, 13], [3, 13], [2, 13], [4.6, 8]];

test("HEY-615: with three peaks of its size a run of 13 workers is booked the largest peak with 20% over, nothing added", () => {
  const lease = leasedFor13(history(...OF_SIZE));
  assert.deepEqual([workers(lease), tenths(lease.memoryBytes), lease.allowedBytes, lease.isLimitBooked], [13, 5.5, undefined, true]);
});

test("HEY-615: peaks made with more workers than the run count toward the three", () => {
  const lease = leasedFor13(history([4.6, 16], [3, 15], [2, 14], [4.6, 8]));
  assert.equal(tenths(lease.memoryBytes), 5.5);
});

test("HEY-615: with two such peaks, or three of which one is under 1 GB, each worker a peak lacked is still added", () => {
  const two = leasedFor13(history([4.6, 13], [3, 13], [4.6, 8]));
  const small = leasedFor13(history([4.6, 13], [3, 13], [0.9, 13], [4.6, 8]));
  assert.deepEqual([tenths(two.memoryBytes), tenths(small.memoryBytes)], [6.8, 6.8]);
});

test("HEY-615: a peak of exactly 1 GB counts toward the three", () => {
  const lease = leasedFor13(history([4.6, 13], [3, 13], [1, 13], [4.6, 8]));
  assert.equal(tenths(lease.memoryBytes), 5.5);
});
