/** HEY-552: a suite is booked and limited by its workers, as any test run (HEY-560), never its command's learnt total times its cores, and no core is kept for a run that is short of memory. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, GB } from "../host-pressure/samples.test.support.ts";
import { isTakingLearntTotal } from "./booking/booking.ts";
import { ADDED_WORKER_BYTES } from "./booking/worker-memory.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { AskedDesk, MadeDesk } from "./desk.test.support.types.ts";
import type { Ask, Lease } from "./index.types.ts";
import { isHelpedByCores } from "./waiting/waiting.ts";

/** The least a `check:changed` names. */
const NAMING_LEAST: Partial<Ask> = { leastBytes: 5.5 * GB };

/** What the desk keeps back of the memory available, past its floor. */
const RESERVE_GB = 2 * GB;

/** The lease of a `check:changed` that asks with `ask` too, on a host whose 3 kept peaks of it were `gigabytes` each, made with `workers` jobs; no peak for 0. */
function changedCheck(gigabytes: number, ask: Partial<Ask> = NAMING_LEAST, workers = 1): Lease {
  const made = learnt(40 * GB);
  const peak = { at: 0, memoryBytes: gigabytes * GB, cores: 1, jobs: workers };
  Object.assign(made.world, { peaks: gigabytes === 0 ? {} : { "cmd:check": [peak, peak, peak] } });
  made.world.units[1] = "agent-org-run-HEY_1";
  asked(made.desk, { pid: 1, name: "check", suite: true, wide: true, wait: true, capsApart: true, scope: "check.scope", jobs: 3, ...ask });
  return leaseOf(made, 1);
}

/** A desk whose host has `free` bytes above its floor, and whose `check` was measured three times at 4.4 GB with 1 job. */
function learnt(free: number): MadeDesk {
  const made = madeUpDesk();
  const sample = { ...made.world.sample, totalBytes: 64 * GB, availableBytes: FLOOR + free } as typeof made.world.sample;
  const peak = { at: 0, memoryBytes: 4.4 * GB, cores: 1, jobs: 1 };
  const { world } = made;
  Object.assign(world, { sample, peaks: { "cmd:check": [peak, peak, peak] } });
  return made;
}

/** Ask at the desk of `made`, of the process `pid`, for the suite `check` of `jobs` cores, as a `budget run` does. */
function check(made: MadeDesk, pid: number, jobs: number): AskedDesk {
  const { units } = made.world;
  units[pid] ??= `agent-org-run-HEY_${pid}`;
  return asked(made.desk, { pid, name: "check", suite: true, wide: true, wait: true, capsApart: true, jobs });
}

const leaseOf = (made: MadeDesk, pid: number): Lease => present(made.desk.leases().find((lease) => lease.pid === pid), `the lease of ${pid}`);

for (const jobs of [3, 5, 8]) {
  test(`a suite of ${jobs} cores whose 1-job runs peaked at 4.4 GB is booked that peak with its margin and 256 MB for each added worker, and limited to it`, () => {
    const made = learnt(40 * GB);
    check(made, 1, jobs);
    const { memoryBytes, allowedBytes = memoryBytes, isLimitBooked } = leaseOf(made, 1);
    const booked = Math.ceil(4.4 * GB * 1.2 + (jobs - 1) * ADDED_WORKER_BYTES);
    assert.deepEqual([memoryBytes, allowedBytes, isLimitBooked], [booked, booked, true]);
  });
}

test("with 11 GB on offer the second of two such suites starts only when more memory is free", () => {
  const made = learnt(RESERVE_GB + 11 * GB);
  check(made, 1, 6);
  check(made, 2, 6);
  made.desk.sweep();
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [1]);
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + RESERVE_GB + 14 * GB } as typeof made.world.sample;
  made.desk.sweep();
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [1, 2]);
});

test("no core is kept for a run that is short of memory, though memory would come free, and none is held back from what runs for it", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 9.6 * GB } as typeof made.world.sample;
  asked(made.desk, { pid: 2, jobs: 2, memoryBytes: 3 * GB });
  asked(made.desk, { pid: 3, jobs: 3, minJobs: 3, memoryBytes: 6.9 * GB, wait: true });
  made.world.now += 240_000;
  made.desk.sweep();
  const waiting = present(made.desk.waiting()[0], "the ask that waits");
  assert.equal(waiting.reserved, undefined);
  assert.equal(isHelpedByCores(waiting), false);
  assert.equal(asked(made.desk, { pid: 5, jobs: 10, memoryBytes: GB, wait: true }).answers[0]?.ok, true);
});

test("the desk says a run is short of memory when its wait names something else first", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 6 * GB } as typeof made.world.sample;
  Object.assign(made.world, { state: { state: "pressure", why: "made up", quiet: 0 } });
  asked(made.desk, { pid: 3, jobs: 3, minJobs: 3, memoryBytes: 6.9 * GB, wait: true });
  const waiting = present(made.desk.waiting()[0], "the ask that waits");
  assert.match(waiting.reason, /under pressure/);
  assert.equal(waiting.shortOfMemory, true);
});

test("a run short of memory whose words name the cores is still not one that cores would help", () => {
  assert.equal(isHelpedByCores({ reason: "waits for CPU: asks for 3 jobs, 0 free", shortOfMemory: true }), false);
  assert.equal(isHelpedByCores({ reason: "waits for CPU: asks for 3 jobs, 0 free" }), true);
});

const booking = ({ memoryBytes, allowedBytes = memoryBytes, isLimitBooked }: Lease): unknown[] => [memoryBytes, allowedBytes, isLimitBooked];

test("HEY-658: a run with a history of small ones is limited to the least its ask names, and booked what it typically takes", () => {
  assert.deepEqual(booking(changedCheck(1)), [2 * GB, 5.5 * GB, true]);
});

for (const [peak, booked, limit] of [[3, 3.6, 5.5], [5, 6, 6]]) {
  test(`HEY-658: 3 kept peaks of ${peak} GB with as many workers as the check starts book it ${booked} GB and limit it to ${limit} GB`, () => {
    assert.deepEqual(booking(changedCheck(peak, NAMING_LEAST, 3)), [Math.ceil(booked * GB), limit * GB, true]);
  });
}

test("HEY-659: 20 kept peaks of 2.6 GB with as many workers book the check 3.1 GB, its typical figure, and limit it to 5.5 GB", () => {
  const made = learnt(40 * GB);
  Object.assign(made.world, { peaks: { "cmd:check": Array.from({ length: 20 }, () => ({ at: 0, memoryBytes: 2.6 * GB, cores: 1, jobs: 3 })) } });
  made.world.units[1] = "agent-org-run-HEY_1";
  asked(made.desk, { pid: 1, name: "check", suite: true, wide: true, wait: true, capsApart: true, scope: "check.scope", jobs: 3, ...NAMING_LEAST });
  const [booked, limit, isLimitBooked] = booking(leaseOf(made, 1));
  assert.deepEqual([Math.round(Number(booked) / GB * 10) / 10, limit, isLimitBooked], [3.1, 5.5 * GB, true]);
});

test("HEY-618: a history over the least its ask names still books more", () => {
  const bytes = Math.ceil(4.4 * GB * 1.2 + 2 * ADDED_WORKER_BYTES);
  assert.deepEqual(booking(changedCheck(4.4)), [bytes, bytes, true]);
});

test("HEY-618: a suite whose ask names no least keeps the 2 GB one", () => {
  assert.deepEqual(booking(changedCheck(1, {})), [2 * GB, 2 * GB, true]);
});

test("HEY-618: a run with no history of few cores is booked and allowed the least its ask names", () => {
  assert.deepEqual(booking(changedCheck(0)), [5.5 * GB, 5.5 * GB, undefined]);
});

test("HEY-618: a run with no history of many cores is allowed what its cores were, over the least", () => {
  assert.deepEqual(booking(changedCheck(0, { ...NAMING_LEAST, jobs: 12 })), [6 * GB, 12 * GB, undefined]);
});

test("HEY-618: a run that the free memory does not hold waits, and is not cut under the least its ask names", () => {
  const made = learnt(RESERVE_GB + 3 * GB);
  Object.assign(made.world, { peaks: {} });
  const { answers } = asked(made.desk, { pid: 1, name: "check", wide: true, wait: true, capsApart: true, scope: "check.scope", jobs: 1, ...NAMING_LEAST });
  assert.deepEqual([made.desk.leases(), answers.filter(({ ok }) => ok)], [[], []]);
});

test("HEY-618: a history of totals that say no jobs is not booked under the least its ask names", () => {
  const made = learnt(40 * GB);
  Object.assign(made.world, { peaks: { "cmd:check": [{ at: 0, memoryBytes: GB, cores: 1 }] } });
  asked(made.desk, { pid: 2, name: "check", suite: true, wide: true, wait: true, ...NAMING_LEAST });
  assert.equal(leaseOf(made, 2).memoryBytes >= 5.5 * GB, true);
});

test("HEY-618: a test run whose ask names no least still takes the total learnt of it, and one that names a least does not", () => {
  const peaks = { "cmd:check": [{ at: 0, memoryBytes: GB, cores: 1 }] };
  const ask: Ask = { pid: 1, name: "check", wide: true };
  assert.deepEqual([isTakingLearntTotal(peaks, ask), isTakingLearntTotal(peaks, { ...ask, ...NAMING_LEAST })], [true, false]);
});
