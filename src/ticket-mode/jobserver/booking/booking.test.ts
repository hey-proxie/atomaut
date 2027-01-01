/** HEY-446: a lease is booked at its measured peak, and allowed what it named */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { Peak, Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";
import type { Ask, Lease } from "../index.types.ts";
import { capOf } from "../leased-command/command-cap.ts";
import { cutTo, isTakingLearntTotal, nextAllowed,roomNeededFor } from "./booking.ts";

const ROOMY = { totalBytes: 512 * GB, availableBytes: 400 * GB };

const peaks = (...figures: readonly (readonly [number, number])[]): Peak[] => figures.map(([gigabytes, jobs], at) => ({ memoryBytes: gigabytes * GB, cores: 1, at, jobs }));

/** That `ask` on a desk that has measured `kept` is given the same jobs, a cap no lower and a booking no higher when its client caps apart. */
function assertCapKept(kept: Peak[], ask: Partial<Ask>): void {
  const [old, apart] = [leaseFor(kept, ask), leaseFor(kept, { ...ask, ...APART })];
  const words = JSON.stringify([ask, kept.map((peak) => gb(peak.memoryBytes)), old, apart]);
  assert.equal(apart.jobs, old.jobs, words);
  assert.ok(capOf(allowed(apart)) >= capOf(allowed(old)), words);
  assert.ok(apart.memoryBytes <= old.memoryBytes, words);
}

/** The lease a fresh desk that has measured `kept` gives the `ask`. */
function leaseFor(kept: Peak[], ask: Partial<Ask>): Lease {
  const { answers } = asked(measured(kept).desk, { pid: 1, ...ask });
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
}

/** A desk on a roomy host that has measured the command `suite` as `kept` says. */
function measured(kept: Peak[]) {
  const made = madeUpDesk();
  made.world.sample = hostSample(ROOMY);
  made.world.peaks = { "cmd:suite": kept };
  return made;
}

const allowed = ({ memoryBytes, allowedBytes = memoryBytes }: Lease): number => allowedBytes;
const figures = (lease: Lease) => [lease.jobs, lease.memoryBytes, lease.allowedBytes];
const gb = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

const SMALL = peaks([4, 8], [5, 8], [4, 8]);
const APART = { capsApart: true, scope: "run-cmd-1.scope" } as const;

test("HEY-446: an ask that names far more than its command's history is booked at its worst peak with a margin, and allowed what it named", () => {
  const lease = leaseFor(SMALL, { ...APART, jobs: 8, memoryBytes: 16 * GB });
  assert.deepEqual([lease.jobs, gb(lease.memoryBytes), lease.allowedBytes], [8, 6, 16 * GB]);
});

test("HEY-446: two peaks do not lower a booking, and three do", () => {
  const ask = { ...APART, jobs: 8, memoryBytes: 16 * GB };
  const two = SMALL.slice(0, 2);
  assert.deepEqual(figures(leaseFor(two, ask)), [8, 16 * GB, undefined]);
  assert.equal(leaseFor(SMALL, ask).allowedBytes, 16 * GB);
});

test("HEY-446: every kept peak counts, a peak made with more jobs is not scaled down, and one made with fewer is scaled up", () => {
  const old = peaks([9, 8], [1, 8], [1, 8], [1, 8], [1, 8], [1, 8], [1, 8]);
  const asks = [[8, 64], [4, 32], [12, 64]].map(([jobs, named]) => ({ ...APART, jobs: jobs, memoryBytes: named * GB }));
  const booked = asks.map((ask) => leaseFor(old, ask));
  assert.deepEqual(booked.map((lease) => gb(lease.memoryBytes)), [10.8, 10.8, 16.2]);
});

test("HEY-446: an ask from a client that does not cap apart, or one that names no memory, is booked as before", () => {
  assert.deepEqual(figures(leaseFor(SMALL, { jobs: 8, memoryBytes: 16 * GB })), [8, 16 * GB, undefined]);
  assert.equal(leaseFor(SMALL, { ...APART, jobs: 8 }).allowedBytes, undefined);
  assert.equal(leaseFor(SMALL, { ...APART, single: true }).allowedBytes, undefined);
});

test("HEY-446: a single process's total, and a total named with no jobs, are booked at the worst peak when the total is more", () => {
  const single = leaseFor(SMALL, { ...APART, single: true, memoryBytes: 16 * GB });
  assert.deepEqual([single.jobs, gb(single.memoryBytes), single.allowedBytes], [1, 6, 16 * GB]);
  const total = leaseFor(SMALL, { ...APART, memoryBytes: 64 * GB });
  assert.equal(total.allowedBytes, 64 * GB);
  assert.ok(total.memoryBytes < 12 * GB, String(gb(total.memoryBytes)));
  assert.deepEqual(figures(leaseFor(SMALL, { ...APART, single: true, memoryBytes: 2 * GB })), [1, 2 * GB, undefined]);
});

test("HEY-446: a command is given as many jobs as their booking fits, where the named figure held fewer", () => {
  const made = measured(SMALL);
  made.world.sample = hostSample();
  const before = asked(made.desk, { pid: 1, jobs: 8, memoryBytes: 48 * GB }).answers[0];
  assert.ok(before.ok);
  assert.equal(before.lease.jobs, 3);
  made.desk.release(before.lease.id);
  const after = asked(made.desk, { pid: 1, jobs: 8, memoryBytes: 48 * GB, ...APART }).answers[0];
  assert.ok(after.ok);
  assert.deepEqual([after.lease.jobs, gb(after.lease.memoryBytes), after.lease.allowedBytes], [8, 6, 48 * GB]);
});

test("HEY-446: an ask cut to the free cores is booked and allowed for the jobs it is given", () => {
  const made = measured(SMALL);
  asked(made.desk, { pid: 2, jobs: 6, name: "other" });
  const answer = asked(made.desk, { pid: 1, ...APART, jobs: 10, minJobs: 2, memoryBytes: 20 * GB }).answers[0];
  assert.ok(answer.ok);
  assert.deepEqual([answer.lease.jobs, gb(answer.lease.memoryBytes), answer.lease.allowedBytes, answer.lease.coreCut], [6, 6, 12 * GB, true]);
});

test("HEY-446: the fewest jobs an ask names are short of memory by their booking, not by the named figure", () => {
  const made = measured(SMALL);
  made.world.sample = hostSample();
  const ask = { pid: 1, jobs: 8, minJobs: 8, memoryBytes: 24 * GB };
  assert.match(JSON.stringify(asked(made.desk, ask).answers), /waits for memory: needs about 24\.0 GB/);
  const answer = asked(made.desk, { ...ask, ...APART }).answers[0];
  assert.ok(answer.ok, JSON.stringify(answer));
});

/** Every mix of a named size, the jobs it is for, a history and a kind of lease. */
function mixes(): [Peak[], Partial<Ask>][] {
  const sizes = [[2, 1], [8, 4], [16, 8], [24, 12]] as const;
  const histories = [SMALL, peaks([1, 1], [1, 1], [1, 1]), peaks([30, 8], [2, 8], [2, 8]), SMALL.slice(0, 1)];
  const kinds = [{}, { single: true }, { elastic: true }] as const;
  const asks = sizes.flatMap(([named, jobs]) => kinds.map((kind) => ({ ...kind, jobs, memoryBytes: named * GB })));
  return histories.flatMap((kept) => asks.map((ask): [Peak[], Partial<Ask>] => [kept, ask]));
}

test("HEY-446: no command's cap is under the one the named figure gave the same grant, for fixed, single and elastic leases", () => {
  for (const [kept, ask] of mixes()) assertCapKept(kept, ask);
});

/** An elastic lease that makes the `ask` and names 2 GB a job, on a host that calmed long enough for it to grow back after it was cut. */
function grown(ask: Partial<Ask>) {
  const made = measured(SMALL);
  made.world.peaks = { "cmd:suite": SMALL };
  const answer = asked(made.desk, { pid: 1, elastic: true, jobs: 8, memoryBytes: 16 * GB, ...ask }).answers[0];
  assert.ok(answer.ok);
  const told = { pid: 1, name: "suite", at: 0, startedJobs: 8, most: 8, perJobBytes: present(answer.lease.elastic, "the elastic terms of the granted lease").perJobBytes, ...(present(answer.lease.elastic, "the elastic terms of the granted lease").allowedPerJobBytes !== undefined && { allowedPerJobBytes: present(answer.lease.elastic, "the elastic terms of the granted lease").allowedPerJobBytes }) };
  made.desk.share({ ...told, running: 0, jobs: 2 });
  const shrunk = made.desk.leases()[0];
  made.world.now += 120_000;
  made.desk.sweep();
  made.world.now += 120_000;
  made.desk.share({ ...told, running: 0, jobs: 8 });
  return { ...made, told, shrunk, lease: made.desk.leases()[0] };
}

test("HEY-446: an elastic lease keeps a booked figure and an allowed one for each job, through a share that grows", () => {
  const [old, apart] = [grown({}).lease, grown(APART).lease];
  assert.deepEqual([old.jobs, old.memoryBytes, old.allowedBytes], [8, 16 * GB, undefined]);
  assert.deepEqual([apart.jobs, gb(apart.memoryBytes), apart.allowedBytes], [8, 6, 16 * GB]);
  const { shrunk } = grown(APART);
  assert.deepEqual([shrunk.jobs, gb(shrunk.memoryBytes), shrunk.allowedBytes], [2, 1.5, 4 * GB]);
});

test("HEY-446: a restarted board puts back what a lease is allowed, and takes an elastic one on with it", () => {
  const { told } = grown(APART);
  const made = measured(SMALL);
  const held = made.desk.hold({ pid: 1, name: "suite", jobs: 8, memoryBytes: 6 * GB, allowedBytes: 16 * GB, at: 0 });
  assert.ok(held.ok);
  assert.equal(held.lease.allowedBytes, 16 * GB);
  made.desk.release(held.lease.id);
  made.desk.share({ ...told, running: 8 });
  assert.equal(made.desk.leases()[0].allowedBytes, 16 * GB);
});

test("HEY-446: a command whose history is only of totals is still cut to the jobs that fit, sharing the total over the free cores", () => {
  const made = measured([]);
  made.world.sample = hostSample({ cores: 7, availableBytes: 12 * GB });
  made.world.peaks = { "cmd:suite": [{ memoryBytes: 10 * GB, cores: 1, at: 0 }] };
  const answer = asked(made.desk, { pid: 1 }).answers[0];
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.deepEqual([answer.lease.jobs, gb(answer.lease.memoryBytes)], [2, 6]);
});

test("HEY-467: a named --memory is what a lease is allowed, below and above the learnt figure, with --jobs, without, single and elastic", () => {
  const command = "o/r:.:0123456789abcdef";
  const kept = { [`command:${command}`]: peaks([6, 1], [6, 1], [6, 1]) };
  for (const shape of [{ jobs: 1 }, {}, { single: true }, { jobs: 1, elastic: true }]) {
    for (const named of [2 * GB, 20 * GB]) assert.equal(allowed(learntLease(kept, { command, memoryBytes: named, ...shape })), named, JSON.stringify(shape));
  }
});

/** The lease `ask` is given on a desk that has learnt `kept` by what a command is. */
function learntLease(kept: Record<string, Peak[]>, ask: Partial<Ask>): Lease {
  const made = measured([]);
  made.world.peaks = kept;
  const { answers } = asked(made.desk, { pid: 1, capsApart: true, ...ask });
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
}

test("HEY-467: only an ask naming no memory and no jobs, not elastic, of a command with history is given its learnt total", () => {
  const known = { "command:known": peaks([4, 1]) };
  const bare = { pid: 1, name: "suite", command: "known" };
  assert.ok(isTakingLearntTotal(known, bare));
  const others: Ask[] = [{ ...bare, jobs: 2 }, { ...bare, memoryBytes: GB }, { ...bare, elastic: true }, { pid: 1, name: "suite" }, { ...bare, command: "unknown" }];
  for (const ask of others) assert.ok(!isTakingLearntTotal(known, ask), JSON.stringify(ask));
});

test("HEY-525: a command nothing is known of is booked at half a gigabyte a job, at least 1 GB in all, only where its client caps by what it is allowed", () => {
  const ask = { pid: 1, name: "x", jobs: 6, scope: "s.scope", capsApart: true };
  const six = { jobs: 6, basis: 6 };
  assert.deepEqual(cutTo({}, { ...ask, jobs: 1 }, { jobs: 1, basis: 1 }), { jobs: 1, memoryBytes: GB });
  assert.deepEqual(cutTo({}, ask, six), { jobs: 6, memoryBytes: 3 * GB, allowedBytes: 6 * GB });
  const whole = { jobs: 6, memoryBytes: 6 * GB };
  assert.deepEqual(cutTo({}, { ...ask, capsApart: false }, six), whole);
  assert.deepEqual(cutTo({}, { ...ask, scope: undefined }, six), whole);
});

test("HEY-541: a fixed lease that gave cores back is told the same next figure after a stop as one that did not, with a learnt total and with none", () => {
  const fixed: Lease = { id: "lease-1", unit: null, name: "suite", jobs: 12, memoryBytes: 20 * GB, pid: 1, at: 0, baselineBytes: 0 };
  const gave: Lease = { ...fixed, jobs: 2, elastic: { startedJobs: 12, perJobBytes: GB, most: 2, workers: 12 }, coresUsed: { jobs: 2, wasFixed: true } };
  const learnt: Peaks[] = [{ "cmd:suite": peaks([20, 6]) }, {}];
  for (const kept of learnt) {
    assert.deepEqual(nextAllowed(kept, gave, hostSample(ROOMY)), nextAllowed(kept, fixed, hostSample(ROOMY)));
  }
});

test("HEY-552: a figure for each job is not multiplied past the worst peak seen when as many jobs were measured", () => {
  const kept = peaks([2.8, 6], [3.98, 6], [2.86, 1]);
  const two = leaseFor(kept, { jobs: 2, ...APART });
  assert.equal(two.memoryBytes, Math.ceil(3.98 * GB * 1.2));
  assert.equal(allowed(two), allowed(leaseFor(kept, { jobs: 2 })), "the cap is what it was");
  assert.ok(leaseFor(kept, { jobs: 8, ...APART }).memoryBytes > 8 * 2.8 * GB, "no run with 8 jobs was measured");
});

test("HEY-610: a command with no scope is booked at all it is allowed, never at a lower measured peak: fixed, single, a total and elastic", () => {
  const unscoped = { capsApart: true } as const;
  assert.deepEqual(figures(leaseFor(SMALL, { ...unscoped, jobs: 8, memoryBytes: 16 * GB })), [8, 16 * GB, undefined]);
  assert.deepEqual(figures(leaseFor(SMALL, { ...unscoped, single: true, memoryBytes: 16 * GB })), [1, 16 * GB, undefined]);
  assert.equal(leaseFor(SMALL, { ...unscoped, memoryBytes: 64 * GB }).allowedBytes, undefined);
  assert.equal(leaseFor(SMALL, { ...unscoped, jobs: 8, memoryBytes: 16 * GB, elastic: true }).allowedBytes, undefined);
});

test("HEY-658: a test run's jobs are booked their typical figure, allowed the worst, and take room for the difference that nothing holds yet", () => {
  const history: Peaks = { "cmd:suite": peaks([2.6, 8], [2.6, 8], [4.4, 8]) };
  const ask: Ask = { pid: 1, name: "suite", wide: true, ...APART };
  const sizing = { jobs: 8, basis: 8 };
  const limit = Math.ceil(4.4 * GB * 1.2);
  const booked = Math.ceil(2.6 * GB * 1.2);
  assert.deepEqual(cutTo(history, ask, sizing), { jobs: 8, memoryBytes: booked, allowedBytes: limit, isLimitBooked: true });
  const held = { id: "lease-1", unit: null, name: "suite", jobs: 1, memoryBytes: GB, startBytes: 2 * GB, pid: 2, at: 0, baselineBytes: 0 };
  assert.deepEqual([roomNeededFor(history, ask, { ...sizing, ledger: [] }), roomNeededFor(history, ask, { ...sizing, ledger: [held] })], [limit, limit - GB]);
});
