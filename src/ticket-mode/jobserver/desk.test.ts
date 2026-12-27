/** HEY-143: leases are given when they fit, waited for when they do not, and taken back when their holder is done or gone */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOOR, GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { DETACHED_IDLE_MS } from "./desk.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { ElasticCorrection, JobsOption, Reasoned, SumsAndWaiting } from "./desk.types.ts";

const PRESSED = { state: "pressure", why: "memory some 12.0%", quiet: 0 } as const;

const granted = ({ answers }: ReturnType<typeof asked>) => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

test("HEY-143: a lease is the caller's run's, with the jobs and memory it names", () => {
  const { desk } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, jobs: 4, memoryBytes: 2 * GB }));
  assert.deepEqual([lease.id, lease.unit, lease.name, lease.jobs, lease.memoryBytes, lease.at], ["lease-1", UNIT_A, "suite", 4, 2 * GB, 1000]);
  assert.deepEqual(desk.leases(), [lease]);
});

test("HEY-143: a lease that names no amounts is given the budget's jobs, and a gigabyte a job", () => {
  const { desk } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1 }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [12, 12 * GB]);
});

test("HEY-143: a command with a history is given its learnt peak", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 5 * GB, cores: 4, at: 0 }] };
  assert.equal(granted(asked(desk, { pid: 1, jobs: 2 })).memoryBytes, 6 * GB);
});

test("HEY-246: a learnt peak past what is free cuts the jobs, down to one that takes what is free while nobody else holds a lease, and is waited for otherwise", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 26 * GB, cores: 4, at: 0 }] };
  const first = granted(asked(desk, { pid: 1, jobs: 2 }));
  assert.deepEqual([first.jobs, first.memoryBytes], [1, Math.round((Math.ceil(26 * GB * 1.2) / 2))]);
  const second = asked(desk, { pid: 2, jobs: 1 });
  assert.equal(second.answers[0]!.ok, false);
  assert.deepEqual(desk.leases().length, 1);
});

test("HEY-246: a command with no history that asks for jobs is given as many as a gigabyte each fits, and one that asks for none takes what is free", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  granted(asked(desk, { pid: 2, jobs: 1, memoryBytes: 4 * GB }));
  const cut = granted(asked(desk, { pid: 1, jobs: 8 }));
  assert.deepEqual([cut.jobs, cut.memoryBytes], [4, 4 * GB]);
  const fresh = madeUpDesk();
  fresh.world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  const whole = granted(asked(fresh.desk, { pid: 1 }));
  assert.deepEqual([whole.jobs, whole.memoryBytes], [8, 8 * GB]);
});

test("HEY-246: a run declaring 12 jobs at 2 GB on a host with 10 GB free is admitted with 4 jobs and 8 GB, by the memory it names", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  const lease = granted(asked(desk, { pid: 1, jobs: 12, memoryBytes: 24 * GB, name: "replay" }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [4, 8 * GB]);
});

test("HEY-246: the same run is admitted with 4 jobs from a measured peak that says 12 jobs took 24 GB, and a peak with no jobs shares its total out", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  world.peaks = { "cmd:replay": [{ memoryBytes: 20 * GB, cores: 4, at: 0, jobs: 12 }] };
  const measured = granted(asked(desk, { pid: 1, jobs: 12, name: "replay" }));
  assert.equal(measured.jobs, 4);
  assert.ok(measured.memoryBytes <= 8 * GB);
  const old = madeUpDesk();
  old.world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  old.world.peaks = { "cmd:replay": [{ memoryBytes: 20 * GB, cores: 4, at: 0 }] };
  assert.equal(granted(asked(old.desk, { pid: 1, jobs: 12, name: "replay" })).jobs, 4);
});

test("HEY-467: the memory named for a job wins over what was measured", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  world.peaks = { "cmd:replay": [{ memoryBytes: 12 * GB, cores: 4, at: 0, jobs: 12 }] };
  const lease = granted(asked(desk, { pid: 1, jobs: 12, memoryBytes: 12 * GB, name: "replay" }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [8, 8 * GB], "1 GB a job as named, not the 1.2 GB measured");
});

test("HEY-246: a total named with no jobs stays a total that waits, with its jobs limited by the measured memory for each", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  world.peaks = { "cmd:replay": [{ memoryBytes: 2 * GB, cores: 4, at: 0, jobs: 1 }] };
  const lease = granted(asked(desk, { pid: 1, memoryBytes: 6 * GB, name: "replay" }));
  assert.equal(lease.memoryBytes, 6 * GB);
  assert.equal(lease.jobs, 2);
  const { desk: other } = madeUpDesk();
  assert.match(JSON.stringify(asked(other, { pid: 1, memoryBytes: 40 * GB, wait: true }).answers), /asks for 40.0 GB/);
});

test("HEY-246: one job that alone could never fit is refused, and one that does not fit now waits when others hold leases", () => {
  const { desk, world } = madeUpDesk();
  assert.match(JSON.stringify(asked(desk, { pid: 1, jobs: 2, memoryBytes: 80 * GB, wait: true }).answers), /asks for 40.0 GB/);
  world.sample = hostSample({ availableBytes: 10 * GB + FLOOR });
  granted(asked(desk, { pid: 2, jobs: 1, memoryBytes: 8 * GB }));
  const waiting = asked(desk, { pid: 1, jobs: 4, memoryBytes: 8 * GB, wait: true });
  assert.deepEqual(waiting.answers, [{ ok: false, waiting: true, reason: "waits for memory: needs about 2.0 GB, 1.0 GB free" }]);
});

test("HEY-143: under pressure nothing is granted: a request is refused, or waits and is given when it passes", () => {
  const { desk, world } = madeUpDesk();
  world.state = PRESSED;
  assert.deepEqual(asked(desk, { pid: 1, jobs: 1 }).answers, [{ ok: false, reason: "waits while the host is under pressure (memory some 12.0%)" }]);
  const waiting = asked(desk, { pid: 1, jobs: 1, wait: true });
  assert.deepEqual(waiting.answers, [{ ok: false, waiting: true, reason: "waits while the host is under pressure (memory some 12.0%)" }]);
  desk.sweep();
  assert.equal(desk.leases().length, 0);
  world.state = { state: "calm", why: "", quiet: 0 };
  desk.sweep();
  assert.equal(granted(waiting).jobs, 1);
});

test("HEY-143: a request that waits for CPU is given when another is released", () => {
  const { desk } = madeUpDesk();
  const first = granted(asked(desk, { pid: 1, jobs: 12, memoryBytes: GB }));
  const second = asked(desk, { pid: 2, jobs: 4, memoryBytes: GB, wait: true });
  assert.equal(second.answers.length, 1);
  assert.equal(desk.release(first.id), true);
  assert.equal(granted(second).jobs, 4);
  assert.equal(desk.release(first.id), false);
});

test("HEY-143: a request that was withdrawn is given nothing", () => {
  const { desk } = madeUpDesk();
  const first = granted(asked(desk, { pid: 1, jobs: 12, memoryBytes: GB }));
  const second = asked(desk, { pid: 2, jobs: 4, memoryBytes: GB, wait: true });
  second.withdraw();
  desk.release(first.id);
  assert.equal(second.answers.length, 1);
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: what the host could never give is refused even when asked to wait", () => {
  const { desk } = madeUpDesk();
  assert.deepEqual(asked(desk, { pid: 9, jobs: 64, wait: true }).answers, [{ ok: false, reason: "asks for 64 jobs, and a shell can be given at most 14: the host has 16 cores and 2 are kept for short work" }]);
  assert.match(JSON.stringify(asked(desk, { pid: 1, jobs: 14, wait: true }).answers), /a run can be given at most 13/);
});

test("HEY-143: a lease ends when its process is gone at a sweep", () => {
  const { desk, world } = madeUpDesk();
  granted(asked(desk, { pid: 1, jobs: 1 }));
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.dead.add(1);
  desk.sweep();
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: a detached lease of a run outlives its process and ends with the run's last scope", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope: `${UNIT_A}-1.scope`, bytes: GB })] });
  granted(asked(desk, { pid: 1, jobs: 1, detached: true }));
  world.dead.add(1);
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.sample = { at: 0, unavailable: "no PSI", cores: 16, freeBytes: GB };
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.sample = hostSample();
  desk.sweep();
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: a detached lease of a person's shell ends after an hour with no heartbeat", () => {
  const { desk, world } = madeUpDesk();
  const { id } = granted(asked(desk, { pid: 9, jobs: 1, detached: true }));
  world.dead.add(9);
  world.now += DETACHED_IDLE_MS - 1;
  desk.sweep();
  assert.equal(desk.heartbeat(id), true);
  world.now += DETACHED_IDLE_MS - 1;
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.now += 1;
  desk.sweep();
  assert.equal(desk.leases().length, 0);
  assert.equal(desk.heartbeat(id), false);
});

test("HEY-143: the budget of a process is its run's, and a session that names none sees what a person's shell would", () => {
  const { desk, world } = madeUpDesk();
  world.state = { state: "busy", why: "load", quiet: 0 };
  granted(asked(desk, { pid: 1, jobs: 2, memoryBytes: GB }));
  assert.equal(desk.budget(1).jobs, 10);
  assert.equal(desk.budget(2).jobs, 5);
  assert.equal(desk.budget(null).jobs, 5);
});

test("HEY-156: a greedy budget run on a calm host leaves 2 cores and 2 GB, and a second asker of one job is granted", () => {
  const { desk, world } = madeUpDesk();
  const greedy = granted(asked(desk, { pid: 1 }));
  assert.deepEqual([greedy.jobs, greedy.memoryBytes], [12, 12 * GB]);
  const reserve = 16 - world.runs - greedy.jobs;
  assert.equal(reserve, 2);
  const second = granted(asked(desk, { pid: 2, jobs: 1, memoryBytes: GB }));
  assert.deepEqual([second.jobs, second.unit], [1, "agent-org-run-HEY_2"]);
  assert.match(JSON.stringify(asked(desk, { pid: 1, jobs: 1 }).answers), /waits for CPU/);
});

test("HEY-246: a learnt peak that no host could give is no reason to refuse a command that names no memory", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 30 * GB, cores: 4, at: 0 }] };
  assert.equal(granted(asked(desk, { pid: 1, jobs: 1, wait: true })).jobs, 1);
});

test("HEY-249: under the floor a lease waits, though nobody holds one, and is granted once memory is back", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 3 * GB });
  const waiting = asked(desk, { pid: 1, jobs: 1, wait: true });
  assert.deepEqual(waiting.answers, [{ ok: false, waiting: true, reason: "waits for memory: the host has 3.0 GB available and keeps 4.0 GB free" }]);
  world.sample = hostSample({ availableBytes: 20 * GB });
  desk.sweep();
  assert.equal(granted(waiting).jobs, 1);
});

test("HEY-249: the lone job starts with less than it was measured to take, but not in under a gigabyte of room", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 26 * GB, cores: 1, at: 0 }] };
  world.sample = hostSample({ availableBytes: 4.5 * GB });
  assert.match((asked(desk, { pid: 1, jobs: 1 }).answers[0] as Reasoned).reason, /^waits for memory: needs about 1\.0 GB, 0\.3 GB free$/);
  world.sample = hostSample({ availableBytes: 8 * GB });
  assert.equal(granted(asked(desk, { pid: 1, jobs: 1 })).memoryBytes, 2 * GB);
});

test("HEY-249: one process that asks for a total holds one token and the whole total, or waits", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB });
  assert.match((asked(desk, { pid: 3, name: "trace-ingest", memoryBytes: 6 * GB, single: true }).answers[0] as Reasoned).reason, /^waits for memory: needs about 6\.0 GB, 4\.0 GB free$/);
  world.sample = hostSample();
  const lease = granted(asked(desk, { pid: 3, name: "trace-ingest", memoryBytes: 6 * GB, single: true }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [1, 6 * GB]);
});

test("HEY-249: what a service grows by after its lease is the reservation in use, not held a second time, and it holds one token", () => {
  const { desk, world } = madeUpDesk();
  const service = "a11ign-trace-ingest.service";
  world.services = { 3: service };
  const lease = granted(asked(desk, { pid: 3, name: "trace-ingest", memoryBytes: 6 * GB, single: true }));
  assert.equal(lease.service, service);
  const before = desk.budget(null);
  world.sample = hostSample({ availableBytes: 23 * GB, services: [{ service, bytes: 5 * GB, recentBytes: 5 * GB }] });
  assert.deepEqual([desk.budget(null).memoryBytes, desk.budget(null).jobs], [before.memoryBytes, before.jobs]);
});

/** The jobs all leases of `desk` hold together. */
const leasedJobs = (desk: ReturnType<typeof madeUpDesk>["desk"]): number => desk.leases().reduce((sum, lease) => sum + lease.jobs, 0);

function assertNeverPast({ sums, waiting }: ReturnType<typeof threeAtOnce>): void {
  assert.ok(sums.every((sum) => sum <= 14), sums.join(" "));
  assert.equal(waiting, 0, "each got its turn");
}

/** Put three asks for `jobs` to a new desk at once, then release its leases one by one: the sum of the leased jobs after each step, and how many still wait. */
function threeAtOnce(jobs: JobsOption): SumsAndWaiting {
  const { desk, world } = madeUpDesk();
  Object.assign(world.units, { 3: "agent-org-run-HEY_3" });
  const sums = [1, 2, 3].map((pid) => (asked(desk, { pid, wait: true, ...jobs }), leasedJobs(desk)));
  while (desk.leases().length > 0) {
    desk.release(desk.leases()[0]!.id);
    sums.push(leasedJobs(desk));
  }
  return { sums, waiting: desk.waiting().length };
}

test("HEY-339: three asks at once on 16 cores never pass them together, by default or with --jobs=12, after each grant and each release", () => {
  for (const jobs of [{}, { jobs: 12 }]) assertNeverPast(threeAtOnce(jobs));
});

/** A desk whose process 9 holds `jobs` of the 16 cores, taken on as it says. */
function heldAt(jobs: number) {
  const made = madeUpDesk();
  assert.ok(made.desk.hold({ pid: 9, name: "held", jobs, memoryBytes: GB, at: 0 }).ok);
  return made;
}

test("HEY-339: a job a caller that holds nothing may always take stops at the cores less the reserve, and a single one at the cores", () => {
  const atThirteen = heldAt(13).desk;
  assert.equal(granted(asked(atThirteen, { pid: 1, jobs: 1 })).jobs, 1);
  const atFourteen = heldAt(14).desk;
  assert.equal(asked(atFourteen, { pid: 1, jobs: 1, wait: true }).answers[0]!.ok, false);
  assert.equal(granted(asked(atFourteen, { pid: 1, single: true, memoryBytes: GB })).jobs, 1);
  const atSixteen = heldAt(16).desk;
  assert.equal(asked(atSixteen, { pid: 1, single: true, memoryBytes: GB, wait: true }).answers[0]!.ok, false);
});

test("HEY-339: a held share goes on the ledger past the cores, and is said once with when and why", () => {
  const { desk, world } = heldAt(12);
  assert.ok(desk.hold({ pid: 1, name: "replay", jobs: 8, memoryBytes: 2 * GB, at: 0, estimated: "connect ENOENT" }).ok);
  assert.equal(leasedJobs(desk), 20);
  assert.equal(desk.budget(null).jobs, 1);
  assert.deepEqual(world.logged.slice(1), [`jobserver: took on replay (${UNIT_A}): 8 jobs, 2.0 GB since 1970-01-01T00:00:00.000Z, started on a local estimate: connect ENOENT`]);
  assert.match(world.logged[0]!, /, held before the board restarted$/);
});

test("HEY-339: a hold for a process that is gone is refused, and one after share took the elastic lease back leaves one lease", () => {
  const { desk, world } = madeUpDesk();
  world.dead.add(1);
  assert.deepEqual(desk.hold({ pid: 1, name: "replay", jobs: 2, memoryBytes: GB, at: 0 }), { ok: false, reason: "no process 1" });
  world.dead.delete(1);
  desk.share({ pid: 1, name: "replay", at: 0, startedJobs: 2, perJobBytes: GB, running: 2 });
  const held = desk.hold({ pid: 1, name: "replay", jobs: 2, memoryBytes: 2 * GB, at: 0 });
  assert.ok(held.ok);
  assert.deepEqual(desk.leases().map(({ id }) => id), [held.lease.id]);
});

/** Put back by `hold` an elastic lease started with `startedJobs`, then ask its share while `running`: the answer is for what runs, on the same lease. */
function assertCorrected({ startedJobs, running }: ElasticCorrection): void {
  const { desk } = madeUpDesk();
  const elastic = { startedJobs, perJobBytes: GB };
  const held = desk.hold({ pid: 1, name: "replay", jobs: startedJobs, memoryBytes: startedJobs * GB, at: 0, elastic });
  assert.ok(held.ok);
  const answer = desk.share({ pid: 1, name: "replay", at: 0, startedJobs, perJobBytes: GB, running });
  assert.equal(answer.ok && answer.jobs, running);
  assert.deepEqual(desk.leases().map(({ id, jobs }) => [id, jobs]), [[held.lease.id, running]]);
}

test("HEY-339: an elastic lease that hold put back is corrected by the next share to what its command runs, grown or shrunk", () => {
  assertCorrected({ startedJobs: 2, running: 8 });
  assertCorrected({ startedJobs: 8, running: 1 });
});

const CANNOT = "13 jobs need 5 of the 6 cores that live runs and services hold; 8 can start now; this cannot start while the runs use what they use now: ask for 8 or fewer, or use --elastic";
const HEAVY_TWO = [{ service: "a", bytes: 2 * GB, recentBytes: 2 * GB }, { service: "b", bytes: 2 * GB, recentBytes: 2 * GB }];

/** A desk whose 4 live runs and 2 heavy services leave 8 cores, asked for 13 jobs and no fewer, to wait. */
function heldOffByRuns() {
  const made = madeUpDesk();
  made.world.runs = 4;
  made.world.sample = hostSample({ services: HEAVY_TWO });
  return { ...made, ask: asked(made.desk, { pid: 1, jobs: 13, minJobs: 13, wait: true }) };
}

test("HEY-395: an ask the live runs hold off is told so, waits, and is given once enough of them end", () => {
  const { desk, world, ask } = heldOffByRuns();
  assert.deepEqual(ask.answers, [{ ok: false, waiting: true, reason: CANNOT }]);
  assert.equal(desk.waiting()[0]!.cannotStart, CANNOT);
  world.runs = 1;
  world.sample = hostSample();
  assert.equal(desk.waiting()[0]!.cannotStart, undefined);
  desk.sweep();
  assert.equal(granted(ask).jobs, 13);
});

test("HEY-395: under pressure the reason it waits for comes first, and that it cannot start follows", () => {
  const { desk, world } = madeUpDesk();
  world.runs = 4;
  world.sample = hostSample({ services: HEAVY_TWO });
  world.state = PRESSED;
  const { answers } = asked(desk, { pid: 1, jobs: 13, minJobs: 13, wait: true });
  assert.deepEqual(answers, [{ ok: false, waiting: true, reason: "waits while the host is under pressure (memory some 12.0%); this cannot start while the runs use what they use now: ask for 8 or fewer, or use --elastic" }]);
  assert.equal(desk.waiting()[0]!.cannotStart, CANNOT);
});

test("HEY-395: an ask above what the host can ever give a run is refused as before", () => {
  const { desk } = madeUpDesk();
  const { answers } = asked(desk, { pid: 1, jobs: 14, minJobs: 14, wait: true });
  assert.deepEqual(answers, [{ ok: false, reason: "asks for 14 jobs, and a run can be given at most 13: the host has 16 cores and the run holds one, and 2 are kept for short work" }]);
});

test("HEY-395: an ask that memory cuts to jobs the runs leave room for is not told it cannot start", () => {
  const { desk, world } = madeUpDesk();
  world.runs = 8;
  world.sample = hostSample({ availableBytes: FLOOR + 6.5 * GB });
  asked(desk, { pid: 2, jobs: 4, memoryBytes: 1 });
  const { answers } = asked(desk, { pid: 1, jobs: 13, wait: true });
  assert.deepEqual(answers, [{ ok: false, waiting: true, reason: "13 jobs (4 fit in memory) need 2 of the 4 cores that leases hold; 2 can start now" }]);
  assert.equal(desk.waiting()[0]!.cannotStart, undefined);
});

test("HEY-434: a single ask that names no memory is one job, with its command's learnt total, not a share of it", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 6 * GB, cores: 4, at: 0, jobs: 12 }] };
  const lease = granted(asked(desk, { pid: 1, single: true }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [1, Math.ceil(6 * GB * 1.2)]);
});

test("HEY-434: a single ask with no history is given 2 GB, less where the room is less, never under 1 GB", () => {
  const given = (availableBytes: number) => {
    const { desk, world } = madeUpDesk();
    world.sample = hostSample({ availableBytes });
    const lease = granted(asked(desk, { pid: 1, single: true }));
    return [lease.jobs, lease.memoryBytes];
  };
  assert.deepEqual(given(10 * GB + FLOOR), [1, 2 * GB]);
  assert.deepEqual(given(3.5 * GB + FLOOR), [1, 1.5 * GB]);
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 0.5 * GB + FLOOR });
  const short = asked(desk, { pid: 1, single: true });
  assert.match(JSON.stringify(short.answers), /needs about 1\.0 GB/);
});

test("HEY-434: a learnt total past what is free is cut while nobody holds a lease, and is waited for otherwise", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 8 * GB + FLOOR });
  world.peaks = { "cmd:suite": [{ memoryBytes: 20 * GB, cores: 1, at: 0 }] };
  const alone = granted(asked(desk, { pid: 1, single: true }));
  assert.ok(alone.memoryBytes <= 8 * GB, `${alone.memoryBytes}`);
  const beside = asked(desk, { pid: 2, single: true });
  assert.match(JSON.stringify(beside.answers), /needs about 24\.0 GB/);
});

test("HEY-434: --single with --jobs is one job, even with more jobs than the host could give", () => {
  const { desk } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, single: true, jobs: 40 }));
  assert.equal(lease.jobs, 1);
});

test("HEY-434: a single ask with no memory that waits is listed as asking for 1 job", () => {
  const { desk, world } = madeUpDesk();
  world.state = PRESSED;
  asked(desk, { pid: 1, single: true, wait: true });
  assert.deepEqual(desk.waiting().map(({ jobs }) => jobs), [1]);
});

const LEARNT = "o/r:.:0123456789abcdef";

test("HEY-467: an ask with an unknown command and an unknown name is given 1 GB a job", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "command:o/r:.:ffffffffffffffff": [{ memoryBytes: 9 * GB, cores: 1, at: 0 }] };
  const lease = granted(asked(desk, { pid: 1, jobs: 1, command: LEARNT }));
  assert.deepEqual([lease.memoryBytes, lease.command], [GB, LEARNT]);
});

test("HEY-467: an ask that says no command is served by the history of its name", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 5 * GB, cores: 1, at: 0 }], [`command:${LEARNT}`]: [{ memoryBytes: 9 * GB, cores: 1, at: 0 }] };
  assert.equal(granted(asked(desk, { pid: 1, jobs: 1 })).memoryBytes, 6 * GB);
});

test("HEY-467: a learnt total is held to the most the host could ever give, so it is never waited for for ever", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { [`command:${LEARNT}`]: [{ memoryBytes: 500 * GB, cores: 1, at: 0 }] };
  asked(desk, { pid: 2, jobs: 1, memoryBytes: GB });
  asked(desk, { pid: 1, command: LEARNT, wait: true });
  assert.match(desk.waiting()[0]!.reason, /needs about [23]\d\.\d GB/);
});

test("HEY-467: the lease keeps its command through a hold, and through an elastic share after a restart", () => {
  const { desk } = madeUpDesk();
  const held = desk.hold({ pid: 1, name: "a", command: LEARNT, jobs: 1, memoryBytes: GB, at: 0 });
  assert.equal(held.ok && held.lease.command, LEARNT);
  desk.share({ pid: 2, name: "b", command: LEARNT, at: 0, startedJobs: 1, perJobBytes: GB, running: 1 });
  assert.deepEqual(desk.leases().map((lease) => lease.command), [LEARNT, LEARNT]);
});

test("HEY-467: a stop records the cap under the name and the command, says so on the run's log, and answers the next figure", () => {
  const { desk, world } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, name: "sw", command: LEARNT, scope: "s.scope", jobs: 1 }));
  world.now = lease.at + 38_000;
  const answer = desk.stopped({ pid: 1, scope: "s.scope", peakBytes: 3 * GB, capBytes: 3 * GB });
  assert.ok(answer.ok);
  assert.deepEqual([answer.nextBytes, answer.isMost], [Math.ceil(3 * GB * 1.2), false]);
  assert.deepEqual(Object.keys(world.peaks), ["cmd:sw", `command:${LEARNT}`]);
  assert.deepEqual(world.stopped, [[UNIT_A, { kind: "command-stopped", command: "sw", pid: 1, resource: "memory", heldMs: 38_000, figure: "3.0 GB" }]]);
  assert.deepEqual(desk.stopped({ pid: 1, scope: "other.scope", peakBytes: GB, capBytes: GB }), { ok: false, reason: "no lease of process 1" });
});

test("HEY-467: a learnt total past the free memory cuts the cores by the same share, so a full pool is not started in part of it", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 8 * GB + FLOOR });
  world.peaks = { [`command:${LEARNT}`]: [{ memoryBytes: 10 * GB, cores: 1, at: 0 }] };
  const lease = granted(asked(desk, { pid: 1, command: LEARNT }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [6, 6 * GB]);
});
