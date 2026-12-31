/** HEY-576: a run that gave its cores back comes back with the cores that are free, whatever its lease. The made-up host has 12 cores to lease. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { fullJobs } from "./booking/ledger.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { BackOp, ParkedDesk, Stopped, TestAsk } from "./desk-resumed.test.types.ts";
import type { Answer, Ask, Lease } from "./index.types.ts";

const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";
const PART = "agent-org-run-HEY_1-cmd-12-break-check.scope";
/** Who runs the suite under a lease. */
const SUITE = {};
const BOTH_OPS = ["suite", "resume"] as const;

test("HEY-576: 6 free cores start the suite that had 11 and the one that had 9, by either way of naming them, memory whole", () => {
  for (const ask of [{ jobs: 11 }, { jobs: 9 }, {}]) {
    for (const op of BOTH_OPS) assertStartsOnSix(ask, op);
  }
});

test("HEY-576: two suites that wait for the same 6 cores both run, each on 3 or more, after at most one more look", () => {
  const made = parked({ jobs: 11 });
  leased(made, { pid: 2, name: "second", jobs: 9 });
  made.desk.park(2, {});
  leave(made, 6);
  const first = back(made, "suite");
  const second = back(made, "suite", 2);
  made.desk.sweep();
  assert.deepEqual([isBooked(first), isBooked(second)], [true, true]);
  assert.ok(leaseOf(made, 1).jobs >= 3 && leaseOf(made, 2).jobs >= 3, `${leaseOf(made, 1).jobs} and ${leaseOf(made, 2).jobs}`);
});

test("HEY-576: one free core starts neither, and the reason names the least", () => {
  for (const jobs of [11, 9]) {
    for (const op of BOTH_OPS) assertWaitsOnOne(jobs, op);
  }
});

test("HEY-576: it waits while the memory that is free does not hold the whole of what it had", () => {
  for (const op of BOTH_OPS) assertWaitsForMemory(op);
});

test("HEY-576: a lease whose booking had come down comes back with the memory it started with", () => {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "check", jobs: 11 });
  Object.assign(leaseOf(made, 1), { startBytes: 4 * GB, memoryBytes: GB });
  made.desk.park(1, {});
  leave(made, 6);
  assert.equal(isBooked(back(made, "suite")), true);
  assert.equal(leaseOf(made, 1).memoryBytes, 4 * GB);
});

test("HEY-576: a lease that had 2 by --jobs=2 starts on 2 and stays fixed", () => {
  for (const op of BOTH_OPS) assertStaysFixed(op);
});

test("HEY-576: once cores come free and the host is calm, the lease that had 11 grows to 11 and no further, its memory unchanged", () => {
  for (const op of BOTH_OPS) assertGrowsBack(op);
});

test("HEY-576: an ask that waits gets back what a resumed suite holds above its least at the next look", () => {
  const made = parked({ jobs: 11 });
  leave(made, 6);
  back(made, "suite");
  Object.assign(made.world.units, { 3: "agent-org-run-HEY_3" });
  const waiting = asked(made.desk, { pid: 3, name: "late", jobs: 3, memoryBytes: GB, wait: true });
  made.desk.sweep();
  assert.equal(isBooked(waiting.answers), true);
  assert.equal(leaseOf(made, 1).jobs, 3);
});

test("HEY-576: a resumed suite that came back with all it had lends what it holds above its least", () => {
  const made = parked({ jobs: 11 });
  back(made, "suite");
  assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).elastic?.startedJobs, leaseOf(made, 1).elastic?.most], [11, 3, 11]);
});

test("HEY-576: a break check's lease and an elastic lease of another name wait for all they had", () => {
  for (const ask of [{ name: "break-check", jobs: 8 }, { elastic: true, jobs: 8 }]) {
    for (const op of BOTH_OPS) assertWaitsForAll(parked(ask), op);
  }
});

test("HEY-576: a fixed and a wide lease whose command made a scope of its own wait for all they had, and keep them", () => {
  for (const ask of [{ jobs: 8 }, { jobs: 8, wide: true }]) {
    for (const op of BOTH_OPS) assertKeepsAll(ask, op);
  }
});

test("HEY-576: parked a second time after it came back with 3, it asks for up to 11 again", () => {
  for (const op of BOTH_OPS) assertAsksAllAgain(op);
});

test("HEY-576: a wide suite that named no least, came back with 3 and waits again, asks for all it began with", () => {
  const made = parked({ jobs: 8, wide: true });
  const other = leave(made, 3);
  back(made, "resume");
  made.desk.park(1, {});
  made.desk.release(other);
  back(made, "resume");
  assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).coresUsed?.wasFixed], [8, undefined]);
});

test("HEY-576: a command stopped for memory after it came back with fewer cores is learnt with the jobs it had, and told the same next allowance", () => {
  const [cut, whole] = [stoppedAfter(4), stoppedAfter(null)];
  assert.deepEqual(cut.learnt, whole.learnt);
  assert.ok(cut.cores === 4 && whole.cores > 4, `came back with ${cut.cores} and ${whole.cores}`);
});

test("HEY-576: a lease whose command made a scope of its own while it was parked waits for all it had", () => {
  for (const op of BOTH_OPS) assertNotedWhileParked(op);
});

test("HEY-576: a resume of a lease that gave back 1 core takes what is free, and no 3 are asked of it", () => {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "check", jobs: 8, wide: true });
  Object.assign(leaseOf(made, 1), { jobs: 1 });
  made.desk.park(1, {});
  leave(made, 2);
  assert.equal(isBooked(back(made, "resume")), true);
  assert.equal(leaseOf(made, 1).jobs, 2);
});

test("HEY-576: a wide lease that is booked whole and held 5 of its 8 asks for those 5, not for all it began with", () => {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "break-check", jobs: 8, wide: true });
  Object.assign(leaseOf(made, 1), { jobs: 5 });
  made.desk.park(1, {});
  back(made, "resume");
  assert.equal(leaseOf(made, 1).jobs, 5);
});

test("HEY-576: a suite that came back as one and then resumes asks for all 11 again, not the 3 it started on", () => {
  const made = parked({ jobs: 11 });
  back(made, "suite");
  made.desk.park(1, {});
  back(made, "resume");
  assert.equal(leaseOf(made, 1).jobs, 11);
});

test("HEY-576: a lease that came back and then gave idle cores back asks for no more than it may still use", () => {
  const made = parked({ jobs: 11 });
  back(made, "suite");
  const { elastic } = leaseOf(made, 1);
  Object.assign(leaseOf(made, 1), { jobs: 4, elastic: { ...elastic, most: 4 } });
  made.desk.park(1, {});
  back(made, "resume");
  assert.equal(leaseOf(made, 1).jobs, 4);
});

test("HEY-576: a suite that named its jobs and held 1 core starts on the 1 that is free", () => {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "check", jobs: 8, wide: true });
  Object.assign(leaseOf(made, 1), { jobs: 1 });
  made.desk.park(1, {});
  leave(made, 1);
  assert.equal(isBooked(back(made, "suite")), true);
  assert.equal(leaseOf(made, 1).jobs, 1);
});

test("HEY-576: a lease that comes back keeps what was known of the cores it used", () => {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "check", jobs: 11 });
  Object.assign(leaseOf(made, 1), { coresUsed: { jobs: 11, last: 1 } });
  made.desk.park(1, {});
  leave(made, 6);
  back(made, "resume");
  assert.deepEqual(leaseOf(made, 1).coresUsed, { jobs: 11, last: 1, wasFixed: true });
});

test("HEY-576: a lease that was fixed, came back and is parked again is booked with all it held when its parker is gone", () => {
  const made = parked({ jobs: 8 });
  back(made, "suite");
  const parker = {};
  made.desk.unpark(1, SUITE);
  made.desk.park(1, parker);
  made.desk.unpark(1, parker);
  assert.equal(leaseOf(made, 1).jobs, 8);
});

/** By `op`, the lease that `ask` got is booked again on the 6 cores that are free, with its memory. */
function assertStartsOnSix(ask: Partial<Ask>, op: BackOp): void {
  const made = parked(ask);
  leave(made, 6);
  assert.equal(isBooked(back(made, op)), true, `${op} ${JSON.stringify(ask)}`);
  assert.deepEqual([fullJobs(leaseOf(made, 1)), leaseOf(made, 1).memoryBytes], [6, made.before.memoryBytes]);
}

/** By `op`, the lease of `jobs` waits on 1 free core. */
function assertWaitsOnOne(jobs: number, op: BackOp): void {
  const made = parked({ jobs });
  leave(made, 1);
  const answers = back(made, op);
  assert.equal(isBooked(answers), false);
  assert.match(answers[0].ok ? "" : answers[0].reason, /asks for 3 jobs, 1 free/);
}

/** By `op`, a lease of 8 GB waits while 7 GB are free. */
function assertWaitsForMemory(op: BackOp): void {
  const made = parked({ jobs: 11, memoryBytes: 8 * GB });
  leased(made, { pid: 9, name: "other", jobs: 1, memoryBytes: made.desk.budget(9).memoryBytes - 7 * GB });
  assert.equal(isBooked(back(made, op)), false, op);
  assert.equal(leaseOf(made, 1).jobs, 0);
}

/** By `op`, a lease of 2 is booked again on 2, as a fixed one. */
function assertStaysFixed(op: BackOp): void {
  const made = parked({ jobs: 2 });
  leave(made, 6);
  assert.equal(isBooked(back(made, op)), true);
  assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).elastic], [2, undefined], op);
}

/** By `op`, a lease of 11 that came back on 6 has 11 again once the other cores are free. */
function assertGrowsBack(op: BackOp): void {
  const made = parked({ jobs: 11 });
  const other = leave(made, 6);
  back(made, op);
  made.desk.release(other);
  settled(made);
  assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).memoryBytes, leaseOf(made, 1).mostJobs], [11, made.before.memoryBytes, 11], op);
}

/** By `op`, the lease of 8 that `ask` got, whose command made a scope of its own, comes back whole and is not cut for an ask that waits. */
function assertKeepsAll(ask: Partial<Ask>, op: BackOp): void {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "check", scope: SCOPE, ...ask });
  madePart(made);
  made.desk.park(1, {});
  assertWaitsForAll(made, op);
  Object.assign(made.world.units, { 3: "agent-org-run-HEY_3" });
  asked(made.desk, { pid: 3, name: "late", jobs: made.desk.budget(3).jobs + 1, memoryBytes: GB, wait: true });
  settled(made);
  assert.equal(leaseOf(made, 1).jobs, 8, `${op} ${JSON.stringify(ask)}`);
}

/** By `op`, a lease of 11 that came back on 3 and is parked again has 11 once they are free. */
function assertAsksAllAgain(op: BackOp): void {
  const made = parked({ jobs: 11 });
  const other = leave(made, 3);
  back(made, op);
  assert.equal(leaseOf(made, 1).jobs, 3);
  made.desk.unpark(1, SUITE);
  made.desk.park(1, {});
  made.desk.release(other);
  back(made, op);
  assert.equal(leaseOf(made, 1).jobs, 11, op);
}

/** By `op`, a lease whose command's scope is first seen while it is parked comes back whole. */
function assertNotedWhileParked(op: BackOp): void {
  const made = parked({ jobs: 8 });
  madePart(made);
  assertWaitsForAll(made, op);
}

/** By `op`, the parked lease of 8 of the process 1 on the desk of `made` is not booked again while 6 cores are free, and then has all 8. */
function assertWaitsForAll(made: MadeDesk, op: BackOp): void {
  const other = leave(made, 6);
  const answers = back(made, op);
  assert.equal(isBooked(answers), false, op);
  made.desk.release(other);
  assert.equal(isBooked(answers), true, op);
  assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).coresUsed?.wasFixed], [8, undefined]);
}

/** The cores a lease came back with beside `free` free cores, or all of them, and what its command, then stopped for memory, is told and learnt with. */
function stoppedAfter(free: number | null): Stopped {
  const made = parked({ jobs: undefined, memoryBytes: undefined });
  if (free !== null) leave(made, free);
  back(made, "suite");
  const cores = fullJobs(leaseOf(made, 1));
  const answer = made.desk.stopped({ pid: 1, scope: SCOPE, peakBytes: 2 * GB, capBytes: 2 * GB });
  return { cores, learnt: [answer, Object.values(made.world.peaks)[0].at(-1)?.jobs] };
}

/** A desk where the process 1 parked the lease that `ask` got. */
function parked(ask: Partial<Ask> = {}): ParkedDesk {
  const made = madeUpDesk();
  const before = leased(made, { pid: 1, name: "check", scope: SCOPE, ...ask });
  made.desk.park(1, {});
  return { ...made, before };
}

/** Lease what `ask` asks for on the desk of `made`, with 1 GB when it names no memory, and give the lease. */
function leased(made: MadeDesk, ask: TestAsk): Lease {
  const { units } = made.world;
  Object.assign(units, { [ask.pid]: units[ask.pid] ?? `agent-org-run-HEY_${ask.pid}` });
  const answer = asked(made.desk, { memoryBytes: GB, ...ask }).answers[0];
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
}

/** Leave only `free` cores of the desk of `made`, by a lease of another process, whose id it gives. */
function leave(made: MadeDesk, free: number): string {
  return leased(made, { pid: 9, name: "other", jobs: made.desk.budget(9).jobs - free }).id;
}

/** The answers that the lease of `pid` on the desk of `made` is told as it asks to be booked again by `op`. */
function back(made: MadeDesk, op: BackOp, pid: number = 1): Answer[] {
  const answers: Answer[] = [];
  const note = (answer: Answer): void => void answers.push(answer);
  if (op === "resume") made.desk.resume(pid, note);
  else made.desk.suite({ pid, by: SUITE }, note);
  return answers;
}

const isBooked = (answers: readonly Answer[]): boolean => answers.at(-1)?.ok === true;

/** The command of the lease of the process 1 on the desk of `made` makes a scope of its own, which a look sees. */
function madePart(made: MadeDesk): void {
  const scopes = [scopeSample({ unit: UNIT_A, scope: PART, bytes: GB, cores: 4 })];
  Object.assign(made.world, { sample: hostSample({ ...made.world.sample, scopes }) });
  made.desk.sweep();
}

/** A look of the desk of `made` after the host has been calm for long enough to grow. */
function settled(made: MadeDesk): void {
  made.desk.sweep();
  Object.assign(made.world, { now: made.world.now + 60_000 });
  made.desk.sweep();
}

/** The lease of the process `pid` on the desk of `made`. */
function leaseOf(made: MadeDesk, pid: number): Lease {
  return present(made.desk.leases().find((lease) => lease.pid === pid), `the lease of process ${pid}`);
}
