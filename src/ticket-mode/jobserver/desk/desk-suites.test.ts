/** HEY-552: the desk serves suites in the order they asked, each on 3 cores or more, on a calm host with memory for them */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { FLOOR, GB, scopeSample } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "../desk.test.support.ts";
import type { AskedDesk, MadeDesk } from "../desk.test.support.types.ts";
import type { Ask, Lease } from "../index.types.ts";
import type { ShortFirst } from "./desk-suites.test.types.ts";

/** A suite's ask, at the desk of `made`, of the process `pid`, which waits, with `over` for what else it names. */
const suite = (made: MadeDesk, pid: number, over: Partial<Ask> = {}): AskedDesk => {
  const { units } = made.world;
  units[pid] ??= `agent-org-run-HEY_${pid}`;
  return asked(made.desk, { pid, name: `suite-${pid}`, suite: true, wide: true, wait: true, ...over });
};

const leaseOf = (made: MadeDesk, pid: number): Lease | undefined => made.desk.leases().find((lease) => lease.pid === pid);
const leased = (made: MadeDesk, pid: number): Lease => present(leaseOf(made, pid), `the lease of the process ${pid}`);
const granted = ({ answers }: AskedDesk): Lease => {
  const [answer] = answers;
  assert.ok(answer?.ok, JSON.stringify(answers));
  return answer.lease;
};
const jobsOf = (made: MadeDesk, ...pids: number[]): (number | undefined)[] => pids.map((pid) => leaseOf(made, pid)?.jobs);
const reasonOf = ({ answers }: AskedDesk): string => {
  const [answer] = answers;
  assert.ok(answer !== undefined && !answer.ok, JSON.stringify(answer));
  return answer.reason;
};
const press = ({ world }: MadeDesk): void => void Object.assign(world, { state: { state: "pressure", why: "memory stalls", quiet: 0 } });
const calm = ({ world }: MadeDesk): void => void Object.assign(world, { state: { state: "calm", why: "nothing is stalling", quiet: 0 } });

test("HEY-552: with room for three, three suites hold leases, each on at least 3 cores", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, totalBytes: 64 * GB, availableBytes: FLOOR + 40 * GB } as typeof made.world.sample;
  for (const pid of [1, 2, 3]) suite(made, pid);
  made.desk.sweep();
  made.desk.sweep();
  assert.equal(made.desk.leases().length, 3);
  assert.ok(made.desk.leases().every((lease) => lease.jobs >= 3), JSON.stringify(jobsOf(made, 1, 2, 3)));
});

test("HEY-552: a suite that took every free core gives back all above its least at the next look", () => {
  const made = madeUpDesk();
  suite(made, 1);
  const [first] = jobsOf(made, 1);
  assert.equal(first, 12);
  assert.deepEqual(present(leased(made, 1).elastic, "its elastic record").startedJobs, 3);
  assert.deepEqual(present(leased(made, 1).elastic, "its elastic record").least, 3);
  for (const pid of [2, 3, 4]) suite(made, pid, { jobs: 3 });
  made.desk.sweep();
  assert.deepEqual(jobsOf(made, 1, 2, 3, 4), [3, 3, 3, 3]);
});

test("HEY-552: with no memory for a third suite, it waits and says what it needs and what is free", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 10 * GB } as typeof made.world.sample;
  suite(made, 1, { jobs: 3 });
  suite(made, 2, { jobs: 3 });
  const third = suite(made, 3);
  made.desk.sweep();
  assert.equal(leaseOf(made, 3), undefined);
  assert.match(reasonOf(third), /waits for memory: needs about 3\.0 GB, 2\.0 GB free/);
});

test("HEY-552: under pressure no suite starts, and the first does once the host is calm", () => {
  const made = madeUpDesk();
  press(made);
  const first = suite(made, 1);
  suite(made, 2);
  made.desk.sweep();
  assert.deepEqual(made.desk.leases(), []);
  assert.match(reasonOf(first), /under pressure/);
  calm(made);
  made.desk.sweep();
  assert.equal(first.answers[1]?.ok, true);
});

test("HEY-552: the first asked is asked first at every change", () => {
  const made = madeUpDesk();
  const held = asked(made.desk, { pid: 2, jobs: 12 });
  suite(made, 3, { jobs: 3 });
  suite(made, 4, { jobs: 3 });
  made.desk.release(granted(held).id);
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [3, 4]);
});

/** A host with 4.6 GB to lease beside a lease of 3 GB, of which a suite that needs 6.9 GB waits first. */
function shortFirst(): ShortFirst {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 9.6 * GB } as typeof made.world.sample;
  const running = asked(made.desk, { pid: 2, jobs: 2, memoryBytes: 3 * GB });
  return { ...made, running, first: suite(made, 3, { jobs: 3, memoryBytes: 6.9 * GB }) };
}

test("HEY-552: with 4.6 GB free, a 3.4 GB suite behind a 6.9 GB one starts at once", () => {
  const made = shortFirst();
  assert.match(reasonOf(made.first), /waits for memory: needs about 6\.9 GB, 4\.6 GB free/);
  const second = suite(made, 4, { jobs: 3, memoryBytes: 3.4 * GB });
  assert.equal(second.answers[0]?.ok, true);
});

test("HEY-552: the first suite is passed over for 5 minutes in all, and then what is freed is kept for it", () => {
  const made = shortFirst();
  assert.equal(suite(made, 4, { jobs: 3, memoryBytes: GB }).answers[0]?.ok, true);
  made.world.now += 299_000;
  assert.equal(suite(made, 5, { jobs: 3, memoryBytes: GB }).answers[0]?.ok, true);
  made.world.now += 1000;
  const late = suite(made, 6, { jobs: 1, memoryBytes: GB });
  assert.equal(leaseOf(made, 6), undefined);
  assert.match(reasonOf(late), /passed over for 5 min|cores are kept for suite-3/);
  made.desk.release(granted(made.running).id);
  made.desk.release(leased(made, 4).id);
  made.desk.release(leased(made, 5).id);
  assert.equal(leaseOf(made, 3)?.jobs, 3);
});

test("HEY-552: no cores are kept for a suite that waits for memory no lease's end would free", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 6.6 * GB } as typeof made.world.sample;
  suite(made, 3, { jobs: 3, memoryBytes: 6.9 * GB });
  suite(made, 4, { jobs: 3, memoryBytes: GB });
  made.world.now += 301_000;
  made.desk.sweep();
  assert.equal(suite(made, 5, { jobs: 3, memoryBytes: GB }).answers[0]?.ok, true);
  assert.equal(present(made.desk.waiting()[0], "the ask that waits").reserved, undefined);
});

test("HEY-552: no cores are kept for any ask that waits for memory no lease's end would free", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 6.6 * GB } as typeof made.world.sample;
  asked(made.desk, { pid: 3, jobs: 3, memoryBytes: 6.9 * GB, wait: true });
  made.world.now += 240_000;
  made.desk.sweep();
  assert.equal(asked(made.desk, { pid: 4, jobs: 3, memoryBytes: 3.4 * GB, wait: true }).answers[0]?.ok, true);
});

test("HEY-552: a suite keeps the turn of when it first asked, and one that says a later time than now asked now", () => {
  const made = madeUpDesk();
  press(made);
  made.world.now = 100_000;
  suite(made, 3, { jobs: 12, minJobs: 12, askedAt: 50_000 });
  suite(made, 4, { jobs: 12, minJobs: 12, askedAt: 10_000 });
  suite(made, 5, { jobs: 12, minJobs: 12, askedAt: 999_000 });
  assert.deepEqual(made.desk.waiting().map(({ since }) => since), [50_000, 10_000, 100_000]);
  calm(made);
  made.desk.sweep();
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [4]);
});

test("HEY-552: a suite of a ticket the board queued itself comes after the others (HEY-523)", () => {
  const made = madeUpDesk();
  made.world.filled = [UNIT_A];
  press(made);
  suite(made, 1, { jobs: 12, minJobs: 12 });
  made.world.now += 1000;
  suite(made, 2, { jobs: 12, minJobs: 12 });
  calm(made);
  made.desk.sweep();
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [2]);
});

test("HEY-552: an earlier suite that the live leases leave no room for holds nobody back", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 2, jobs: 9 });
  made.world.units[3] = present(made.world.units[2], "the run of the process 2");
  suite(made, 3, { jobs: 8, minJobs: 8 });
  suite(made, 4, { jobs: 3 });
  assert.equal(leaseOf(made, 4)?.jobs, 3);
});

test("HEY-552: an earlier suite that has been short of memory for 10 minutes holds nobody back", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 22 * GB } as typeof made.world.sample;
  asked(made.desk, { pid: 2, jobs: 2, memoryBytes: 12 * GB });
  suite(made, 3, { jobs: 3, memoryBytes: 18 * GB });
  assert.equal(suite(made, 4, { jobs: 1, memoryBytes: GB }).answers[0]?.ok, true);
  made.world.now += 300_000;
  made.desk.sweep();
  suite(made, 5, { jobs: 1, memoryBytes: GB });
  assert.equal(leaseOf(made, 5), undefined);
  made.world.now += 300_000;
  made.desk.sweep();
  assert.equal(leaseOf(made, 5)?.jobs, 1);
});

test("HEY-552: --jobs=1 gets 1, and --min-jobs=1 --jobs=8 gets at least 3 or waits", () => {
  const made = madeUpDesk();
  suite(made, 1, { jobs: 1 });
  assert.deepEqual(jobsOf(made, 1), [1]);
  asked(made.desk, { pid: 2, jobs: 9 });
  const two = suite(made, 3, { jobs: 8, minJobs: 1 });
  assert.equal(leaseOf(made, 3), undefined);
  assert.match(reasonOf(two), /\(3 at least\)/);
});

test("HEY-552: a suite that names no cores waits for 3, and takes no fewer", () => {
  const made = madeUpDesk();
  const held = asked(made.desk, { pid: 2, jobs: 10 });
  const waits = suite(made, 3);
  assert.match(reasonOf(waits), /waits for CPU: asks for 3 jobs, 2 free/);
  made.desk.release(granted(held).id);
  assert.ok(leased(made, 3).jobs >= 3);
});

test("HEY-552: on a busy host a suite's share does not take its memory under that of 3 cores", () => {
  const made = madeUpDesk();
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  for (const pid of [5, 6, 7, 8, 9]) asked(made.desk, { pid, jobs: 1, memoryBytes: 1 });
  suite(made, 3);
  assert.ok(leased(made, 3).jobs >= 3);
  assert.ok(leased(made, 3).memoryBytes >= 3 * GB, String(leased(made, 3).memoryBytes));
});

test("HEY-552: neither pressure nor a call-back takes a suite under its least", () => {
  const made = madeUpDesk();
  suite(made, 1);
  press(made);
  made.desk.sweep();
  assert.equal(leased(made, 1).jobs, 3);
  calm(made);
  made.world.starts = [{ key: "HEY-9", jobs: 14 }] as never;
  made.desk.sweep();
  assert.equal(leased(made, 1).jobs, 3);
});

/** The jobs of the lease of the process 1 after one more look of the desk of `made`, three minutes on. */
function jobsAfterLook(made: MadeDesk): number {
  made.desk.sweep();
  const { jobs } = leased(made, 1);
  const { world } = made;
  world.now += 180_000;
  return jobs;
}

test("HEY-552: idle cores go back from a suite down to its least and no further", () => {
  const made = madeUpDesk();
  const scope = "agent-org-run-HEY_1-cmd-1.scope";
  suite(made, 1, { scope });
  made.world.sample = { ...made.world.sample, inUse: 0, scopes: [scopeSample({ unit: UNIT_A, scope, bytes: 1, cores: 0.1 })] } as typeof made.world.sample;
  const seen = Array.from({ length: 6 }, () => jobsAfterLook(made));
  assert.equal(Math.min(...seen), 3, String(seen));
});

test("HEY-552: a suite lease put back after a restart keeps its mark", () => {
  const made = madeUpDesk();
  const put = made.desk.hold({ pid: 1, name: "suite", jobs: 5, memoryBytes: GB, at: 0, suite: 3 });
  assert.equal(put.ok && put.lease.suite, 3);
});

test("HEY-552: memory that a running lease uses past its booking counts as coming free, so it is kept for the first in line", () => {
  const made = madeUpDesk();
  const used = scopeSample({ unit: UNIT_A, scope: "over.scope", bytes: 5 * GB });
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 6 * GB, scopes: [used] } as typeof made.world.sample;
  asked(made.desk, { pid: 2, jobs: 1, memoryBytes: 2 * GB, scope: "over.scope" });
  suite(made, 3, { jobs: 3, memoryBytes: 9 * GB });
  assert.equal(suite(made, 5, { jobs: 3, memoryBytes: GB }).answers[0]?.ok, true);
  made.world.now += 301_000;
  assert.match(reasonOf(suite(made, 4, { jobs: 3, memoryBytes: GB })), /cores are kept for suite-3|passed over/);
});
