/** The desk parks a lease whose run waits for a suite slot, and books it again (HEY-506). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";
import type { Answer, Ask, Lease } from "../index.types.ts";
import { parkedIn, parkedLease, parkedWords, resumingWaiter } from "./parking.ts";
import type { ParkedLease } from "./parking.types.ts";
import { namedAsk } from "./waiting.ts";

test("a parked lease stays with nothing booked, is listed by what it gave back, and is not small", () => {
  const made = holding();
  made.desk.sweep();
  assert.equal(made.desk.park(1, {}), true);
  assert.equal(made.desk.park(2, {}), false);
  assert.deepEqual(made.desk.held().jobs, 0);
  assert.deepEqual(made.desk.held().memoryBytes, 0);
  assert.deepEqual(parkedIn(made.desk.leases()).map(parkedWords), ["parked: check gave back 8 cores while its test suite waits to start"]);
  made.world.now += 3_600_000;
  made.desk.sweep();
  assert.deepEqual(made.desk.small(), []);
});

test("resume waits while fewer than its least are free, goes ahead of a later ask, and books the free cores with its memory whole", () => {
  const made = holding();
  made.desk.park(1, {});
  const [other] = [10, 2].map((jobs) => asked(made.desk, { pid: 2, jobs, wait: true }).answers[0]);
  const later = asked(made.desk, { pid: 3, jobs: 4, wait: true });
  const answers: boolean[] = [];
  const note = (answer: Answer): void => {
    answers.push(answer.ok);
  };
  made.desk.resume(1, note);
  assert.deepEqual(answers, [false]);
  made.desk.release(other.ok ? other.lease.id : "");
  assert.deepEqual(answers, [false, true]);
  const resumed = present(made.desk.leases().find((lease) => lease.pid === 1), "the lease of process id 1");
  assert.deepEqual([resumed.jobs, resumed.memoryBytes], [8, 1024 ** 3]);
  assert.equal(parkedIn(made.desk.leases()).length, 0);
  later.withdraw();
});

test("a lease is booked again, with no admission, when the last who parked it is gone", () => {
  const made = holding();
  const [one, two] = [{}, {}];
  made.desk.park(1, one);
  made.desk.park(1, two);
  asked(made.desk, { pid: 2, jobs: 12 });
  made.desk.unpark(1, one);
  assert.equal(jobsOf(made)[0], 0);
  made.desk.unpark(1, two);
  assert.equal(jobsOf(made)[0], 8);
});

test("a resume of a lease that is not parked answers at once, and one whose lease ends while it waits is told so", () => {
  const made = holding();
  const answers: boolean[] = [];
  const note = (answer: Answer): void => {
    answers.push(answer.ok);
  };
  made.desk.resume(1, note);
  made.desk.resume(2, note);
  assert.deepEqual(answers, [true, false]);
  made.desk.park(1, {});
  asked(made.desk, { pid: 2, jobs: 12 });
  made.desk.resume(1, note);
  made.desk.release(made.desk.leases()[0].id);
  assert.deepEqual(answers, [true, false, false, false]);
  assert.deepEqual(made.desk.waiting(), []);
});

test("a parked elastic lease is not grown by its share", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, elastic: true, jobs: 8, name: "check" });
  made.desk.park(1, {});
  const share = made.desk.share({ pid: 1, name: "check", at: 0, startedJobs: 8, perJobBytes: 1, running: 1 });
  assert.equal(share.ok && share.jobs, 8);
  assert.deepEqual(jobsOf(made), [0]);
});

test("a command stopped while its lease is parked is learnt with the jobs it gave back", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, jobs: 8, name: "check", scope: "s" });
  made.desk.park(1, {});
  made.desk.stopped({ pid: 1, scope: "s", peakBytes: 1, capBytes: 1024 ** 3 });
  assert.equal(present(Object.values(made.world.peaks)[0].at(-1), "the last peak record of the first command").jobs, 8);
});

test("a parked elastic lease takes no part of what the other elastic leases share", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, elastic: true, name: "one" });
  made.desk.park(1, {});
  asked(made.desk, { pid: 2, elastic: true, name: "two" });
  const other = made.desk.leases()[1];
  const share = made.desk.share({ pid: 2, name: "two", at: 0, startedJobs: other.jobs, perJobBytes: 1, running: 1 });
  assert.equal(share.ok && share.jobs, other.jobs);
});

test("a parked lease is not listed as held back by its quota", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, jobs: 8, name: "check", scope: "s.scope" });
  made.world.sample = { ...made.world.sample, scopes: [{ scope: "s.scope", unit: "u", bytes: 1, throttledShare: 1 }] } as unknown as typeof made.world.sample;
  assert.equal(made.desk.heldBack().length, 1);
  made.desk.park(1, {});
  assert.deepEqual(made.desk.heldBack(), []);
});

test("HEY-575: a resume of an old lease has waited since it was asked, not since the lease began", () => {
  const waiter = resumingWaiter(present(parkedLease(OLD_LEASE) as ParkedLease, "a parked lease"), () => {}, { now: 1_200_000, least: 1 });
  const { since, waitedMs } = namedAsk(waiter, 1_201_000);
  assert.deepEqual({ since, waitedMs }, { since: 1_200_000, waitedMs: 1000 });
});

const OLD_LEASE: Lease = { id: "1", pid: 7, name: "tests", unit: null, jobs: 2, memoryBytes: 1, at: 0 } as Lease;

const jobsOf = (made: ReturnType<typeof holding>): number[] => made.desk.leases().map((lease) => lease.jobs);

/** A desk on a host where the run of process 1 holds a lease of 8. */
function holding() {
  const made = madeUpDesk();
  const lease = asked(made.desk, { pid: 1, jobs: 8, memoryBytes: 1024 ** 3, name: "check" }).answers[0];
  assert.equal(lease.ok, true);
  return made;
}

test("HEY-546: a wide lease that began with 8 and named a least of 1 comes back with the 3 that are free, its memory whole, and keeps what it has asked for", () => {
  const { made, other, answers, note } = parkedWide({ minJobs: 1 });
  made.desk.resume(1, note);
  assert.deepEqual(answers.map(({ ok }) => ok), [true]);
  assert.deepEqual([made.desk.leases()[0].jobs, made.desk.leases()[0].memoryBytes], [3, 4 * 1024 ** 3]);
  made.desk.park(1, {});
  assert.equal(parkedIn(made.desk.leases())[0].jobs, 3);
  made.desk.release(other);
  made.desk.resume(1, note);
  assert.equal(made.desk.leases()[0].jobs, 8, "what it began with, not what it last came back with");
});

test("HEY-546: it waits while fewer are free than the least it named, and then takes what is free", () => {
  const { made, other, answers, note } = parkedWide({ minJobs: 4 });
  made.desk.resume(1, note);
  assert.deepEqual(answers.map(({ ok }) => ok), [false]);
  assert.equal(made.desk.waiting()[0].least, 4);
  assert.match(answers[0].ok ? "" : answers[0].reason, /asks for 4 jobs, 3 free/);
  made.desk.release(other);
  assert.deepEqual(answers.map(({ ok }) => ok), [false, true]);
  assert.equal(made.desk.leases()[0].jobs, 8);
});

test("HEY-576: a wide lease that named no least comes back with the 3 that are free", () => {
  const { made, answers, note } = parkedWide({});
  made.desk.resume(1, note);
  assert.deepEqual(answers.map(({ ok }) => ok), [true]);
  assert.deepEqual([made.desk.leases()[0].jobs, made.desk.leases()[0].memoryBytes], [3, 4 * 1024 ** 3]);
});

test("HEY-576: a break check's lease waits for all it had", () => {
  const { made, other, answers, note } = parkedWide({ wide: undefined, elastic: true, minJobs: 1 });
  made.desk.resume(1, note);
  assert.deepEqual(answers.map(({ ok }) => ok), [false]);
  made.desk.release(other);
  assert.equal(made.desk.leases()[0].jobs, 8);
});

test("HEY-546: it waits while the memory that is free does not hold the whole of what it had", () => {
  const { made, answers, note } = parkedWide({ minJobs: 1 });
  const free = made.desk.budget(2).memoryBytes;
  assert.equal(asked(made.desk, { pid: 3, jobs: 1, memoryBytes: free - 3.5 * 1024 ** 3 }).answers[0].ok, true);
  made.desk.resume(1, note);
  assert.deepEqual(answers.map(({ ok }) => ok), [false]);
});

test("HEY-546: a least above the jobs the lease began with asks for no more than those", () => {
  const { made, answers, note } = parkedWide({ minJobs: 10 });
  made.desk.resume(1, note);
  assert.match(answers[0].ok ? "" : answers[0].reason, /asks for 8 jobs, 3 free/);
});

test("HEY-546: a new ask that is short of its least is still told the jobs it asked for", () => {
  const made = madeUpDesk();
  const free = made.desk.budget(2).jobs;
  asked(made.desk, { pid: 2, jobs: free - 3, memoryBytes: 1024 ** 3 });
  const answer = asked(made.desk, { pid: 1, jobs: 8, minJobs: 4, memoryBytes: 1024 ** 3 }).answers[0];
  assert.match(answer.ok ? "" : answer.reason, /asks for 8 jobs, 3 free/);
});

/** A desk whose process 1 parked a wide lease of 8, as `ask` changes it, while process 2 holds all but 3 of the cores then free. */
function parkedWide(ask: Partial<Ask>) {
  const made = madeUpDesk();
  const first = asked(made.desk, { pid: 1, name: "suite", wide: true, jobs: 8, memoryBytes: 4 * 1024 ** 3, scope: "s.scope", ...ask }).answers[0];
  assert.equal(first.ok && first.lease.jobs, 8);
  made.desk.park(1, {});
  const free = made.desk.budget(2).jobs;
  const other = asked(made.desk, { pid: 2, jobs: free - 3, memoryBytes: 1024 ** 3 }).answers[0];
  assert.equal(other.ok, true);
  const answers: Answer[] = [];
  const note = (answer: Answer): void => void answers.push(answer);
  return { made, other: other.ok ? other.lease.id : "", answers, note };
}
