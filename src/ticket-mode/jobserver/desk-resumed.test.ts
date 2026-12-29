/** HEY-576: a run that gave its cores back comes back with the cores that are free, whatever its lease. The made-up host has 12 cores to lease. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Answer, Ask, Lease } from "./index.types.ts";

const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";
const PART = "agent-org-run-HEY_1-cmd-12-break-check.scope";
/** Who runs the suite under a lease. */
const SUITE = {};

/** The lease of the process `pid` on the desk of `made`. */
const leaseOf = ({ desk }: MadeDesk, pid: number): Lease => present(desk.leases().find((lease) => lease.pid === pid), `the lease of process ${pid}`);

/** Lease to the process `pid` what `ask` asks for, with 1 GB when it names no memory, and give the lease. */
function leased({ desk, world }: MadeDesk, ask: Partial<Ask> & Pick<Ask, "pid">): Lease {
  world.units[ask.pid] ??= `agent-org-run-HEY_${ask.pid}`;
  const answer = asked(desk, { memoryBytes: GB, ...ask }).answers[0];
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
}

/** A desk where the process 1 parked the lease that `ask` got, and what `taken` does to the cores has been done. */
function parked(ask: Partial<Ask> = { jobs: 11 }): MadeDesk & { before: Lease } {
  const made = madeUpDesk();
  const before = leased(made, { pid: 1, name: "check", scope: SCOPE, ...ask });
  made.desk.park(1, {});
  return { ...made, before };
}

/** Leave only `free` cores of the desk of `made`, by a lease of the process `pid`, whose id it gives. */
function leave(made: MadeDesk, free: number, pid: number = 9): string {
  return leased(made, { pid, name: "other", jobs: made.desk.budget(pid).jobs - free, memoryBytes: GB }).id;
}

/** The answers that the lease of `pid` is told as it asks to be booked again, by the op `suite` or `resume`. */
function back({ desk }: MadeDesk, op: "suite" | "resume", pid: number = 1): Answer[] {
  const answers: Answer[] = [];
  const note = (answer: Answer): void => void answers.push(answer);
  if (op === "resume") desk.resume(pid, note);
  else desk.suite({ pid, by: SUITE }, note);
  return answers;
}

const isBooked = (answers: readonly Answer[]): boolean => answers.at(-1)?.ok === true;

/** A look of the desk after the host has been calm for long enough to grow. */
function settled({ desk, world }: MadeDesk): void {
  desk.sweep();
  world.now += 60_000;
  desk.sweep();
}

test("HEY-576: 6 free cores start the suite that had 11 and the one that had 9, by either way of naming them, memory whole", () => {
  for (const ask of [{ jobs: 11 }, { jobs: 9 }, {}]) {
    for (const op of ["suite", "resume"] as const) {
      const made = parked(ask);
      leave(made, 6);
      assert.equal(isBooked(back(made, op)), true, `${op} ${JSON.stringify(ask)}`);
      assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).memoryBytes], [6, made.before.memoryBytes]);
    }
  }
});

test("HEY-576: two suites that wait for the same 6 cores both run, each on 3 or more, after at most one more look", () => {
  const made = parked({ jobs: 11 });
  leased(made, { pid: 2, name: "second", jobs: 9 });
  made.desk.park(2, {});
  leave(made, 6);
  const first = back(made, "suite", 1);
  const second = back(made, "suite", 2);
  made.desk.sweep();
  assert.deepEqual([isBooked(first), isBooked(second)], [true, true]);
  assert.ok(leaseOf(made, 1).jobs >= 3 && leaseOf(made, 2).jobs >= 3, `${leaseOf(made, 1).jobs} and ${leaseOf(made, 2).jobs}`);
});

test("HEY-576: one free core starts neither, and the reason names the least", () => {
  for (const jobs of [11, 9]) {
    for (const op of ["suite", "resume"] as const) {
      const made = parked({ jobs });
      leave(made, 1);
      const answers = back(made, op);
      assert.equal(isBooked(answers), false);
      assert.match(answers[0].ok ? "" : answers[0].reason, /asks for 3 jobs, 1 free/);
    }
  }
});

test("HEY-576: it waits while the memory that is free does not hold the whole of what it had", () => {
  for (const op of ["suite", "resume"] as const) {
    const made = parked({ jobs: 11, memoryBytes: 8 * GB });
    leased(made, { pid: 9, name: "other", jobs: 1, memoryBytes: made.desk.budget(9).memoryBytes - 7 * GB });
    assert.equal(isBooked(back(made, op)), false, op);
    assert.equal(leaseOf(made, 1).jobs, 0);
  }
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
  for (const op of ["suite", "resume"] as const) {
    const made = parked({ jobs: 2 });
    leave(made, 6);
    assert.equal(isBooked(back(made, op)), true);
    assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).elastic], [2, undefined], op);
  }
});

test("HEY-576: once cores come free and the host is calm, the lease that had 11 grows to 11 and no further, its memory unchanged", () => {
  for (const op of ["suite", "resume"] as const) {
    const made = parked({ jobs: 11 });
    const other = leave(made, 6);
    back(made, op);
    made.desk.release(other);
    settled(made);
    assert.deepEqual([leaseOf(made, 1).jobs, leaseOf(made, 1).memoryBytes, leaseOf(made, 1).mostJobs], [11, made.before.memoryBytes, 11], op);
  }
});

test("HEY-576: an ask that waits gets back what a resumed suite holds above its least at the next look", () => {
  const made = parked({ jobs: 11 });
  leave(made, 6);
  back(made, "suite");
  made.world.units[3] = "agent-org-run-HEY_3";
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
    for (const op of ["suite", "resume"] as const) assertWaitsForAll(parked(ask), op);
  }
});

test("HEY-576: a fixed and a wide lease whose command made a scope of its own wait for all they had, and keep them", () => {
  for (const ask of [{ jobs: 8 }, { jobs: 8, wide: true }]) {
    for (const op of ["suite", "resume"] as const) {
      const made = madeUpDesk();
      leased(made, { pid: 1, name: "check", scope: SCOPE, ...ask });
      made.world.sample = hostSample({ ...made.world.sample, scopes: [scopeSample({ unit: UNIT_A, scope: PART, bytes: GB, cores: 4 })] });
      made.desk.sweep();
      made.desk.park(1, {});
      assertWaitsForAll(made, op);
      made.world.units[3] = "agent-org-run-HEY_3";
      asked(made.desk, { pid: 3, name: "late", jobs: made.desk.budget(3).jobs + 1, memoryBytes: GB, wait: true });
      settled(made);
      assert.equal(leaseOf(made, 1).jobs, 8, `${op} ${JSON.stringify(ask)}`);
    }
  }
});

/** The lease of 8 of the process 1, parked, is not booked again while 6 cores are free, and then has all 8. */
function assertWaitsForAll(made: MadeDesk, op: "suite" | "resume"): void {
  const other = leave(made, 6);
  const answers = back(made, op);
  assert.equal(isBooked(answers), false, op);
  made.desk.release(other);
  assert.equal(isBooked(answers), true, op);
  assert.equal(leaseOf(made, 1).jobs, 8);
}

test("HEY-576: parked a second time after it came back with 3, it asks for up to 11 again", () => {
  for (const op of ["suite", "resume"] as const) {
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
});

test("HEY-576: a wide suite that named no least, came back with 3 and waits again, asks for all it began with", () => {
  const made = parked({ jobs: 8, wide: true });
  const other = leave(made, 3);
  back(made, "resume");
  made.desk.park(1, {});
  made.desk.release(other);
  back(made, "resume");
  assert.equal(leaseOf(made, 1).jobs, 8);
});

test("HEY-576: a command stopped for memory after it came back with fewer cores is learnt with the jobs it had, and told the same next allowance", () => {
  const stopped = (free: number | null): unknown => {
    const made = parked({ jobs: undefined, memoryBytes: undefined });
    if (free !== null) leave(made, free);
    back(made, "suite");
    const answer = made.desk.stopped({ pid: 1, scope: SCOPE, peakBytes: 2 * GB, capBytes: 2 * GB });
    return [answer, Object.values(made.world.peaks)[0].at(-1)?.jobs, made.before.jobs];
  };
  assert.deepEqual(stopped(4), stopped(null));
});

test("HEY-576: a lease whose command made a scope of its own while it was parked waits for all it had", () => {
  for (const op of ["suite", "resume"] as const) {
    const made = parked({ jobs: 8 });
    made.world.sample = hostSample({ ...made.world.sample, scopes: [scopeSample({ unit: UNIT_A, scope: PART, bytes: GB, cores: 4 })] });
    made.desk.sweep();
    assertWaitsForAll(made, op);
  }
});

test("HEY-576: a resume of a lease that gave back 1 core takes it, and no 3 are asked of it", () => {
  const made = madeUpDesk();
  leased(made, { pid: 1, name: "check", jobs: 8, wide: true });
  Object.assign(leaseOf(made, 1), { jobs: 1 });
  made.desk.park(1, {});
  leave(made, 2);
  assert.equal(isBooked(back(made, "resume")), true);
  assert.equal(leaseOf(made, 1).jobs, 2);
});
