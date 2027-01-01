/** HEY-655: a lease whose caller named no --jobs gives cores back, down to a fair share, to an ask that has waited a minute */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { cpuLimits } from "../cpu-limits/limits.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Ask, Lease, ShareAsk } from "./index.types.ts";

const SERVICE = "atomaut-ticket-HEY_654-eval-calibrate.service";
const LONG_PID = 3;
const LOOK_MS = 5000;

/** Assert that the long run asked with `over` keeps its cores beside a check that waits. */
function assertKeepsAll(over: Partial<Ask>): void {
  const made = incidentHost();
  made.world.runs = 0;
  assert.equal(longRun(made.desk, over).jobs, 14);
  made.world.runs = 1;
  const waiting = check(made.desk);
  looks(made, 300_000);
  assert.deepEqual([waiting.answers.at(-1)?.ok, made.desk.leases()[0].jobs], [false, 14]);
}

/** A calm host of 16 cores with one core for its live runs, so 13 can be leased, where process 3 is in a service outside every run. */
function incidentHost(): MadeDesk {
  const made = madeUpDesk();
  made.world.runs = 1;
  made.world.services = { [LONG_PID]: SERVICE };
  return made;
}

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

const longRun = (desk: Desk, over: Partial<Ask> = {}): Lease => granted(asked(desk, { pid: LONG_PID, name: "eval-calibrate", ...over }));

const leaseOf = (desk: Desk, name: string): Lease => present(desk.leases().find((each) => each.name === name), `the lease of ${name}`);

const check = (desk: Desk, over: Partial<Ask> = {}): ReturnType<typeof asked> => asked(desk, { pid: 1, name: "check-changed", jobs: 8, minJobs: 3, suite: true, wait: true, ...over });

/** Have the desk of `made` look at the host of its world every 5 seconds for `ms`. */
function looks(made: MadeDesk, ms: number): void {
  const { desk, world } = made;
  for (let passed = 0; passed < ms; passed += LOOK_MS) {
    world.now += LOOK_MS;
    desk.sweep();
  }
}

test("HEY-655: a check that needs 3 jobs starts within 2 minutes beside a run that took all that was free", () => {
  const made = incidentHost();
  const long = longRun(made.desk);
  assert.equal(long.jobs, 13);
  const waiting = check(made.desk);
  looks(made, 55_000);
  assert.deepEqual([waiting.answers.at(-1)?.ok, leaseOf(made.desk, "eval-calibrate").jobs], [false, 13], "nothing is taken before a minute");
  looks(made, 60_000);
  assert.deepEqual([granted(waiting).jobs, leaseOf(made.desk, "eval-calibrate").jobs], [3, 10]);
});

test("HEY-655: two such checks both start, and the long run goes no lower than what they need", () => {
  const made = incidentHost();
  longRun(made.desk);
  const first = check(made.desk, { scope: "first-cmd-1.scope" });
  const second = check(made.desk, { pid: 2, scope: "second-cmd-1.scope" });
  looks(made, 115_000);
  assert.deepEqual([first.answers.at(-1)?.ok, second.answers.at(-1)?.ok, ...made.desk.leases().map(({ jobs }) => jobs)], [true, true, 7, 3, 3]);
});

test("HEY-655: a long run never goes under its fair share, and an ask that needs more waits", () => {
  const made = incidentHost();
  longRun(made.desk);
  const large = asked(made.desk, { pid: 1, name: "large", jobs: 8, minJobs: 8, wait: true });
  looks(made, 300_000);
  assert.deepEqual([large.answers.at(-1)?.ok, leaseOf(made.desk, "eval-calibrate").jobs], [false, 13]);
});

test("HEY-655: a long run gives down to its fair share for one ask alone", () => {
  const made = incidentHost();
  longRun(made.desk);
  const half = asked(made.desk, { pid: 2, name: "half", jobs: 7, minJobs: 7, wait: true });
  looks(made, 115_000);
  assert.deepEqual([granted(half).jobs, leaseOf(made.desk, "eval-calibrate").jobs], [7, 6]);
});

test("HEY-655: the CPU quota of a long run in a scope falls with its cores", () => {
  const made = incidentHost();
  const scope = "atomaut-cmd-long.scope";
  longRun(made.desk, { pid: 1, scope });
  made.world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope, bytes: GB, cores: 13 })] });
  const quota = (): number | null => cpuLimits({ leases: made.desk.leases(), waiting: 1, sample: present(made.world.sample, "the sample") as ReturnType<typeof hostSample>, now: made.world.now, runs: 1 }).find((each) => each.scope === scope)?.cores ?? null;
  assert.equal(quota(), 13);
  const waiting = check(made.desk, { pid: 2 });
  looks(made, 115_000);
  assert.deepEqual([granted(waiting).jobs, quota()], [3, 10]);
});

const shareAsk = ({ pid, name, at, elastic }: Lease, running: number): ShareAsk => ({ pid, name, at, startedJobs: present(elastic, "the elastic part").startedJobs, perJobBytes: present(elastic, "the elastic part").perJobBytes, running });

test("HEY-655: an elastic run is told its smaller share and keeps its booked jobs until it reports fewer", () => {
  const made = incidentHost();
  const long = longRun(made.desk, { elastic: true });
  const waiting = check(made.desk);
  looks(made, 65_000);
  const answer = made.desk.share(shareAsk(long, 13));
  assert.ok(answer.ok);
  assert.deepEqual([answer.jobs, leaseOf(made.desk, "eval-calibrate").jobs, waiting.answers.at(-1)?.ok], [10, 13, false]);
  made.desk.share(shareAsk(long, 10));
  assert.deepEqual(made.world.logged.filter((line) => line.includes("gives back")), ["jobserver: eval-calibrate (HEY-654) gives back 3 of its 13 cores: check-changed (HEY-1) waits"]);
  assert.deepEqual([granted(waiting).jobs, leaseOf(made.desk, "eval-calibrate").jobs], [3, 10]);
});

test("HEY-655: a ticket the board queued itself gets cores from such a run, after every other ask", () => {
  const made = incidentHost();
  made.world.filled = [UNIT_A];
  longRun(made.desk);
  const filled = check(made.desk);
  looks(made, 115_000);
  assert.deepEqual([granted(filled).jobs, leaseOf(made.desk, "eval-calibrate").jobs], [3, 10]);
});

test("HEY-655: a person's --min-jobs lease beside the long run pays nothing for a filled ask", () => {
  const made = incidentHost();
  made.world.filled = [UNIT_A];
  granted(asked(made.desk, { pid: 2, name: "break-check", jobs: 6, minJobs: 1, elastic: true }));
  longRun(made.desk);
  const filled = check(made.desk);
  looks(made, 115_000);
  assert.deepEqual([granted(filled).jobs, leaseOf(made.desk, "break-check").jobs, leaseOf(made.desk, "eval-calibrate").jobs], [3, 6, 4]);
  const person = made.desk.givingBack().map(({ name }) => name);
  assert.deepEqual(person, []);
});

test("HEY-655: a lease that named --jobs gives nothing", () => {
  const made = incidentHost();
  longRun(made.desk, { jobs: 13 });
  const waiting = check(made.desk);
  looks(made, 300_000);
  assert.deepEqual([waiting.answers.at(-1)?.ok, leaseOf(made.desk, "eval-calibrate").jobs], [false, 13]);
});

test("HEY-655: on an idle host a run gets all that is free and keeps it", () => {
  const made = incidentHost();
  assert.equal(longRun(made.desk).jobs, 13);
  looks(made, 1_800_000);
  assert.equal(leaseOf(made.desk, "eval-calibrate").jobs, 13);
});

test("HEY-655: a long run that gave cores to a check gets them back after it ends", () => {
  const made = incidentHost();
  longRun(made.desk);
  const waiting = check(made.desk);
  looks(made, 115_000);
  const { id } = granted(waiting);
  assert.equal(leaseOf(made.desk, "eval-calibrate").jobs, 10);
  made.desk.release(id);
  looks(made, 120_000);
  assert.equal(leaseOf(made.desk, "eval-calibrate").jobs, 13);
});

test("HEY-655: nothing is stopped, the long run keeps its memory, and that memory is not given twice", () => {
  const made = incidentHost();
  const { memoryBytes, allowedBytes } = longRun(made.desk, { memoryBytes: 20 * GB });
  const short = asked(made.desk, { pid: 2, name: "big", jobs: 1, memoryBytes: 8 * GB, wait: true });
  const waiting = check(made.desk, { memoryBytes: GB });
  looks(made, 300_000);
  const long = leaseOf(made.desk, "eval-calibrate");
  assert.deepEqual([granted(waiting).jobs, long.jobs, long.memoryBytes, long.allowedBytes], [3, 10, memoryBytes, allowedBytes]);
  assert.deepEqual([short.answers.at(-1)?.ok, made.world.stopped], [false, []]);
});

test("HEY-655: the desk says once on its log which run gives back, how much and who waits", () => {
  const made = incidentHost();
  longRun(made.desk);
  check(made.desk);
  looks(made, 300_000);
  assert.deepEqual(made.world.logged.filter((line) => line.includes("gives back")), ["jobserver: eval-calibrate (HEY-654) gives back 3 of its 13 cores: check-changed (HEY-1) waits"]);
});

test("HEY-655: while it waits, atomaut budget names the run that gives back at the next look", () => {
  const made = incidentHost();
  longRun(made.desk);
  check(made.desk);
  made.world.now += 60_000;
  assert.deepEqual(made.desk.givingBack(), [{ name: "eval-calibrate", unit: null, service: SERVICE, wide: true, cores: 3, caller: "check-changed (HEY-1)", more: 0 }]);
});

test("HEY-655: an ask short of memory ahead of a check does not stop the long run giving it cores", () => {
  const made = incidentHost();
  const { id } = granted(asked(made.desk, { pid: 4, name: "brief", jobs: 2 }));
  longRun(made.desk);
  made.desk.release(id);
  const short = asked(made.desk, { pid: 2, name: "memory-hog", jobs: 1, memoryBytes: 23 * GB, wait: true });
  const waiting = check(made.desk, { suite: false, jobs: 3, minJobs: undefined });
  looks(made, 115_000);
  assert.deepEqual([short.answers.at(-1)?.ok, granted(waiting).jobs], [false, 3]);
});

test("HEY-655: a run whose command made scopes of its own keeps its cores, which those scopes hold", () => {
  const made = incidentHost();
  const scope = "atomaut-cmd-1.scope";
  longRun(made.desk, { pid: 1, scope });
  const part = scopeSample({ unit: UNIT_A, scope: "atomaut-cmd-1123-break-check.scope", bytes: GB, cores: 2 });
  made.world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope, bytes: GB, cores: 13 }), part] });
  const waiting = check(made.desk, { pid: 2 });
  looks(made, 300_000);
  assert.deepEqual([waiting.answers.at(-1)?.ok, leaseOf(made.desk, "eval-calibrate").jobs], [false, 13]);
});

test("HEY-655: a lease of budget acquire, and a break check's, give nothing: their holders were told what they may start", () => {
  for (const over of [{ detached: true }, { name: "break-check" }]) assertKeepsAll(over);
});

/** The lines of the log in the `world` of `made` that say a run gives back. */
const saidGivingBack = ({ world }: MadeDesk): string[] => world.logged.filter((line) => line.includes("gives back"));

/** A lease of `--min-jobs` for process 2 on `desk`, of `jobs` cores that may go down to one. */
const leastLease = (desk: Desk, jobs: number): Lease => granted(asked(desk, { pid: 2, name: "replay", jobs, minJobs: 1, elastic: true }));

test("HEY-655: nothing is logged of a --min-jobs lease that gives back", () => {
  const made = incidentHost();
  const replay = leastLease(made.desk, 13);
  check(made.desk);
  made.world.now += 60_000;
  const answer = made.desk.share(shareAsk(replay, 10));
  assert.deepEqual([answer.ok && answer.jobs, saidGivingBack(made)], [10, []]);
});

test("HEY-655: a run that a busy host makes smaller beside a round is not logged as giving back to it", () => {
  const made = incidentHost();
  leastLease(made.desk, 8);
  const long = longRun(made.desk, { elastic: true });
  made.world.starts = [{ key: "HEY-9", jobs: 1 }];
  made.world.runs = 3;
  const answer = made.desk.share(shareAsk(long, 1));
  assert.ok(answer.ok && answer.jobs < long.jobs, JSON.stringify(answer));
  assert.deepEqual(saidGivingBack(made), []);
});

test("HEY-655: an ask short of memory ahead of a check does not stop an elastic long run being told to give", () => {
  const made = incidentHost();
  const { id } = granted(asked(made.desk, { pid: 4, name: "brief", jobs: 2 }));
  const long = longRun(made.desk, { elastic: true });
  made.desk.release(id);
  asked(made.desk, { pid: 2, name: "memory-hog", jobs: 1, memoryBytes: 23 * GB, wait: true });
  check(made.desk, { suite: false, jobs: 3, minJobs: undefined });
  made.world.now += 60_000;
  const answer = made.desk.share(shareAsk(long, long.jobs));
  assert.deepEqual([long.jobs, answer.ok && answer.jobs], [11, 10]);
});

test("HEY-655: a ticket the board queued itself that is short of memory takes nothing from a person's --min-jobs lease", () => {
  const made = incidentHost();
  made.world.filled = [UNIT_A];
  leastLease(made.desk, 13);
  check(made.desk, { memoryBytes: 40 * GB, suite: false });
  made.world.now += 60_000;
  assert.deepEqual(made.desk.givingBack(), []);
});

test("HEY-655: an ask that a little memory is lacking for does not stop the long run giving cores to a check behind it", () => {
  const made = incidentHost();
  const { id } = granted(asked(made.desk, { pid: 4, name: "brief", jobs: 2 }));
  const long = longRun(made.desk, { elastic: true });
  made.desk.release(id);
  const short = asked(made.desk, { pid: 2, name: "memory-hog", jobs: 1, memoryBytes: 12 * GB, wait: true });
  check(made.desk, { suite: false, jobs: 3, minJobs: undefined });
  made.world.now += 60_000;
  const answer = made.desk.share(shareAsk(long, long.jobs));
  assert.deepEqual([short.answers.at(-1)?.ok, answer.ok && answer.jobs], [false, 10]);
});

test("HEY-655: an ask short of memory takes no cores from the long run, whose memory stays booked", () => {
  const made = incidentHost();
  leastLease(made.desk, 5);
  longRun(made.desk, { elastic: true, memoryBytes: GB });
  const short = asked(made.desk, { pid: 4, name: "memory-hog", jobs: 1, memoryBytes: 19 * GB, wait: true });
  made.world.now += 60_000;
  assert.deepEqual([short.answers.at(-1)?.ok, made.desk.givingBack().map(({ name, cores }) => [name, cores])], [false, [["replay", 3]]]);
});
