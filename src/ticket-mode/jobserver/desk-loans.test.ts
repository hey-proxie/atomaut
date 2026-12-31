/** HEY-616: a core nobody named and nothing uses is lent, not booked */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { budgetSamples } from "../board-figures/budget-figures.ts";
import { cpuLimits } from "../cpu-limits/limits.ts";
import type { HostSample, ScopeSample } from "../host-pressure/sample.types.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { BREAK_CHECK_LEASE } from "./booking/lease-parts.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk, World } from "./desk.test.support.types.ts";
import type { GivenShare } from "./desk-loans.test.types.ts";
import type { Ask, Lease } from "./index.types.ts";
import { idleLeases } from "./resizing/idle-cores.ts";
import { lentLines, lentLineWords } from "./resizing/loans.ts";

const LOOK_MS = 5000;
/** The looks of a whole window, the first included. */
const WINDOW_LOOKS = 60_000 / LOOK_MS + 1;
/** The looks of the window after which a named lease is said to be mostly idle. */
const IDLE_LOOKS = 180_000 / LOOK_MS + 1;
const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";

/** A suite's ask as `check:changed` makes it: atomaut's own `--jobs`, half the host. */
const SUITE: Partial<Ask> = { name: "check:changed", jobs: 8, minJobs: 3, ownJobs: true, suite: true, wide: true, scope: SCOPE };

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

const leaseOf = ({ desk }: MadeDesk, pid = 1): Lease => present(desk.leases().find((lease) => lease.pid === pid), "the lease of the given process");

const bookedAndLent = (made: MadeDesk, pid = 1): [number, number] => {
  const { jobs, lent = 0 } = leaseOf(made, pid);
  return [jobs, lent];
};

/** The suite of the first acceptance scenario, once it has lent. */
function lentSuite(): MadeDesk {
  const made = started(SUITE, 2);
  looks(made, WINDOW_LOOKS);
  return made;
}

/** A desk whose first lease is `ask`, over a scope that uses `cores`, beside one live run, which holds one core and leaves 13 of the 16 to be leased. */
function started(ask: Partial<Ask>, cores: number): MadeDesk {
  const made = madeUpDesk();
  made.world.runs = 1;
  uses(made.world, { cores });
  granted(asked(made.desk, { pid: 1, ...ask }));
  return made;
}

/** The host of `world`, whose scope of the first lease is as `over` says. */
function uses(world: World, over: Partial<ScopeSample>): void {
  Object.assign(world, { sample: hostSample({ inUse: 0.1, scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, ...over })] }) });
}

function looks({ desk, world }: MadeDesk, count: number): void {
  for (let look = 0; look < count; look++) {
    Object.assign(world, { now: world.now + LOOK_MS });
    desk.sweep();
  }
}

const quotaOf = ({ desk, world }: MadeDesk): number | null => present(
  cpuLimits({ leases: desk.leases(), waiting: 0, sample: world.sample as HostSample, now: world.now + 60_000, runs: world.runs }).find((limit) => limit.scope === SCOPE),
  "the limit of the lender's scope",
).cores;

test("HEY-616: a suite on 8 cores that used 2 for 60 s is booked 3 and lends 5, its quota and workers unchanged", () => {
  const made = started(SUITE, 2);
  const [quota, workers] = [quotaOf(made), leaseOf(made).elastic?.workers];
  looks(made, WINDOW_LOOKS - 1);
  assert.deepEqual(bookedAndLent(made), [3, 5], "under 60 s, from its start (HEY-634)");
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [3, 5]);
  assert.deepEqual([quotaOf(made), leaseOf(made).elastic?.workers], [quota, workers]);
});

test("HEY-616: the figures count what is booked, and publish what is lent", () => {
  const { desk, world } = lentSuite();
  const host = { sample: world.sample, state: world.state, ledger: desk.leases(), peaks: {}, runs: world.runs };
  const samples = budgetSamples((name, value, labels = {}) => ({ labels: { __name__: name, ...labels }, value }), { host, waits: [], earlier: new Map(), teams: new Set() });
  const valuesOf = (name: string) => samples.filter((sample) => sample.labels.__name__ === name).map((sample) => [sample.labels.name, sample.value]);
  assert.deepEqual(valuesOf("atomaut_cores_leased"), [["check-changed", 3]]);
  assert.deepEqual(valuesOf("atomaut_cores_lent"), [["check-changed", 5]]);
});

test("HEY-616: a lender says how many of its cores are lent and the most it used", () => {
  const made = lentSuite();
  assert.deepEqual(lentLines(made.desk.leases()).map(lentLineWords), ["check:changed (HEY-1) has 5 of its 8 cores lent: it used at most 2 in 60 s"]);
});

test("HEY-616: the next ask is given a lent core without waiting, and the lender's quota falls to what is booked, until it ends", () => {
  const made = lentSuite();
  const before = quotaOf(made);
  const next = granted(asked(made.desk, { pid: 2, name: "sample", scope: "agent-org-run-HEY_2-cmd-2.scope" }));
  assert.equal(next.jobs, 10);
  assert.equal(quotaOf(made), 3);
  made.desk.release(next.id);
  assert.equal(quotaOf(made), before);
});

test("HEY-616: a busy lender is booked its cores again at the next look, on a busy host too", () => {
  const made = lentSuite();
  Object.assign(made.world, { state: { state: "busy", why: "the processors are busy", quiet: 0 } });
  uses(made.world, { cores: 2.5 });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [8, 0]);
});

test("HEY-616: a lender its quota stops is booked its cores again too", () => {
  const made = lentSuite();
  uses(made.world, { cores: 2, throttledShare: 0.5 });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [8, 0]);
});

test("HEY-616: a busy lender takes back only what is free, and the rest once the other ends", () => {
  const made = lentSuite();
  const next = granted(asked(made.desk, { pid: 2, name: "sample", jobs: 8, scope: "agent-org-run-HEY_2-cmd-2.scope" }));
  uses(made.world, { cores: 3 });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [5, 3]);
  made.desk.release(next.id);
  uses(made.world, { cores: 4.5 });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [8, 0]);
});

test("HEY-616: a lender of many cores is not booked less than it would be busy on", () => {
  const made = started({ ...SUITE, jobs: 12 }, 6);
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [8, 4]);
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [8, 4]);
});

test("HEY-616: a break check that used 1 of 8 cores is booked 2, and its next copy may use what nobody else took", () => {
  const made = started({ name: BREAK_CHECK_LEASE, jobs: 8, minJobs: 1, ownJobs: true, elastic: true, scope: SCOPE }, 1);
  const lease = leaseOf(made);
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [2, 6]);
  const share = () => made.desk.share({ pid: 1, name: BREAK_CHECK_LEASE, scope: SCOPE, at: lease.at, startedJobs: 8, most: 8, least: 1, perJobBytes: GB, running: 8, jobs: 8, ownJobs: true });
  assert.equal((share() as GivenShare).jobs, 8);
  assert.deepEqual(bookedAndLent(made), [2, 6], "copies under way are not booked for being under way");
  const next = granted(asked(made.desk, { pid: 2, name: "sample", jobs: 11, scope: "agent-org-run-HEY_2-cmd-2.scope" }));
  assert.equal(next.jobs, 11);
  assert.equal((share() as GivenShare).jobs, 2, "no copy starts on a core given away");
});

/** A break check of 8 cores, at most 8 and at least 1, that used 1 of them and lent 6. */
const lentCheck = (): MadeDesk => {
  const made = started({ name: BREAK_CHECK_LEASE, jobs: 8, minJobs: 1, ownJobs: true, elastic: true, scope: SCOPE }, 1);
  looks(made, WINDOW_LOOKS);
  return made;
};

/** What the next `share` of the check of {@link lentCheck} answers at the `desk`, with `running` copies of it under way. */
const shareOf = ({ desk }: MadeDesk, running = 1): number => {
  const answer = desk.share({ pid: 1, name: BREAK_CHECK_LEASE, scope: SCOPE, at: present(desk.leases()[0], "the check").at, startedJobs: 8, most: 8, least: 1, perJobBytes: GB, running, jobs: 8, ownJobs: true });
  return (answer as GivenShare).jobs;
};

test("HEY-616: a lender of a host under pressure is told 1 and has no loan left, as any elastic lease", () => {
  const made = lentCheck();
  Object.assign(made.world, { state: { state: "pressure", why: "memory", quiet: 0 } });
  assert.equal(shareOf(made), 1);
  assert.deepEqual(bookedAndLent(made), [1, 0]);
});

test("HEY-616: a lender is not owed an even part beside another elastic lease, which gets what it does not use", () => {
  const made = lentCheck();
  const other = granted(asked(made.desk, { pid: 2, name: "sample", jobs: 13, minJobs: 1, elastic: true, scope: "agent-org-run-HEY_2-cmd-2.scope" }));
  const answer = made.desk.share({ pid: 2, name: "sample", at: other.at, startedJobs: other.jobs, most: 13, least: 1, perJobBytes: GB, running: other.jobs, jobs: 13 });
  assert.deepEqual([other.jobs, (answer as GivenShare).jobs], [11, 11]);
});

test("HEY-616: a wide lender still gives cores back to an ask that has waited a minute", () => {
  const made = started({ ...SUITE, suite: undefined, jobs: 12, minJobs: 1 }, 5);
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [7, 5]);
  const waiting = asked(made.desk, { pid: 2, name: "big", jobs: 10, minJobs: 10, wait: true });
  looks(made, WINDOW_LOOKS);
  assert.equal(granted(waiting).jobs, 10);
});

test("HEY-616: the memory booked to a lender that named none does not fall below what it uses", () => {
  const made = madeUpDesk();
  uses(made.world, { cores: 1, bytes: 2 * GB });
  const { allowedBytes, memoryBytes } = granted(asked(made.desk, { pid: 1, name: "replay", elastic: true, memoryBytes: undefined, scope: SCOPE }));
  looks(made, 120);
  assert.equal(leaseOf(made).allowedBytes, allowedBytes ?? memoryBytes, "what it is allowed stays");
  assert.ok((leaseOf(made).lent ?? 0) > 0);
  assert.ok(leaseOf(made).memoryBytes >= 2 * GB && leaseOf(made).memoryBytes <= 3 * GB, `booked ${leaseOf(made).memoryBytes / GB} GB`);
});

test("HEY-616: a lease taken outside any run is measured by its process tree", () => {
  const made = madeUpDesk();
  Object.assign(made.world, { sample: hostSample({ cores: 16 }) });
  const lease = granted(asked(made.desk, { pid: 9, name: "reading" }));
  Object.assign(made.world, { sample: hostSample({ treeCores: { [lease.id]: 2 } }) });
  looks(made, WINDOW_LOOKS);
  assert.equal(lease.jobs, 12);
  assert.deepEqual(bookedAndLent(made, 9), [3, 9]);
});

test("HEY-616: a caller's own --jobs is kept", () => {
  const made = started({ name: "reading", jobs: 8, scope: SCOPE }, 1);
  looks(made, 15 * WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [8, 0]);
});

test("HEY-616: a lease whose use cannot be told is booked whole, also once it has lent", () => {
  const made = lentSuite();
  uses(made.world, { cores: undefined });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [8, 0]);
  uses(made.world, { cores: 2 });
  looks(made, WINDOW_LOOKS - 1);
  assert.deepEqual(bookedAndLent(made), [8, 0], "watched for under 60 s again");
});

test("HEY-616: a run's lease with no scope lends nothing, since part of its work is in the run's scopes", () => {
  const made = madeUpDesk();
  const lease = granted(asked(made.desk, { pid: 1, name: "review" }));
  Object.assign(made.world, { sample: hostSample({ treeCores: { [lease.id]: 1 } }) });
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [lease.jobs, 0]);
});

test("HEY-616: a lender that is parked for its suite is parked with all it had", () => {
  const made = lentSuite();
  made.desk.park(1, {});
  assert.equal(leaseOf(made).parked?.jobs !== undefined &&  leaseOf(made).lent === undefined, true);
  assert.deepEqual(lentLines(made.desk.leases()), []);
});

test("HEY-616: a lease of one process's memory lends nothing", () => {
  const made = started({ name: "install", jobs: undefined, single: true, scope: SCOPE }, 0);
  const { jobs } = leaseOf(made);
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [jobs, 0]);
});

test("HEY-616: a lease with cores on loan that could hold more is not named too small", () => {
  const made = started({ name: "check", jobs: 8, ownJobs: true, scope: SCOPE }, 2);
  looks(made, 15 * WINDOW_LOOKS);
  assert.ok((leaseOf(made).lent ?? 0) > 0);
  assert.deepEqual(made.desk.small(), []);
});

test("HEY-616: a call-back that can take nothing booked from a lender leaves its loan", () => {
  const made = lentSuite();
  asked(made.desk, { pid: 2, name: "big", jobs: 11, minJobs: 11, wait: true });
  looks(made, 2 * WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [3, 5]);
});

test("HEY-616: a wide lender of a host short of memory is cut as any wide lease, and has no loan left", () => {
  const made = lentSuite();
  uses(made.world, { cores: 2 });
  made.world.sample = { ...(made.world.sample as HostSample), availableBytes: GB / 4 };
  looks(made, 1);
  assert.equal(leaseOf(made).lent, undefined);
});

test("HEY-616: another scope held by its quota does not make a lender busy", () => {
  const made = lentSuite();
  const quiet = scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, cores: 2 });
  const held = scopeSample({ unit: UNIT_A, scope: "agent-org-run-HEY_1-cmd-9.scope", bytes: GB, cores: 2, throttledShare: 0.5 });
  Object.assign(made.world, { sample: hostSample({ inUse: 0.1, scopes: [quiet, held] }) });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [3, 5]);
});

test("HEY-616: a lender that needs more over a window, without being busy, is booked no more than is free", () => {
  const made = lentSuite();
  const other = granted(asked(made.desk, { pid: 2, name: "sample", jobs: 10, scope: "agent-org-run-HEY_2-cmd-2.scope" }));
  assert.equal(other.jobs, 10);
  uses(made.world, { cores: 2.4 });
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [3, 5]);
});

/** A command that named `--jobs=9` and `--min-jobs=3`. */
const NAMED_LEAST: Partial<Ask> = { name: "reading", jobs: 9, minJobs: 3 };

const figuresOf = ({ desk, world }: MadeDesk, figure: string): unknown[] => {
  const host = { sample: world.sample, state: world.state, ledger: desk.leases(), peaks: {}, runs: world.runs };
  const samples = budgetSamples((name, value, labels = {}) => ({ labels: { __name__: name, ...labels }, value }), { host, waits: [], earlier: new Map(), teams: new Set() });
  return samples.filter((sample) => sample.labels.__name__ === figure).map((sample) => sample.value);
};

test("HEY-634: a suite started on 8 of 13 cores is booked 3 at once and lends 5, and is told and held to 8", () => {
  const made = madeUpDesk();
  made.world.runs = 1;
  uses(made.world, { cores: undefined });
  const told = granted(asked(made.desk, { pid: 1, ...SUITE }));
  assert.deepEqual([told.jobs, told.lent, told.elastic?.workers], [8, undefined, 8]);
  assert.deepEqual(bookedAndLent(made), [3, 5]);
  assert.deepEqual(figuresOf(made, "atomaut_cores_leased"), [3]);
  const limits = cpuLimits({ leases: made.desk.leases(), waiting: 1, sample: made.world.sample as HostSample, now: made.world.now + 60_000, runs: made.world.runs });
  assert.deepEqual([limits.find((limit) => limit.scope === SCOPE)?.cores, leaseOf(made).elastic?.workers], [8, 8]);
  assert.deepEqual(lentLines(made.desk.leases()).map(lentLineWords), ["check:changed (HEY-1) has 5 of its 8 cores lent: it starts on what it said it needs"]);
});

test("HEY-634: a break check that asked for up to 8 cores and is given all 8 is booked 1", () => {
  assert.deepEqual(bookedAndLent(justStarted({ name: BREAK_CHECK_LEASE, jobs: 8, minJobs: 1, ownJobs: true, elastic: true })), [1, 7]);
});

test("HEY-634: a command that named --jobs=9 --min-jobs=3 is booked 3, and stays so while it uses at most 1.4", () => {
  const made = justStarted(NAMED_LEAST);
  assert.deepEqual(bookedAndLent(made), [3, 6]);
  uses(made.world, { cores: 1.4 });
  looks(made, 5 * WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [3, 6]);
});

test("HEY-634: a --min-jobs of 1 is the least, and is not raised", () => {
  const made = justStarted({ ...NAMED_LEAST, minJobs: 1 });
  uses(made.world, { cores: 0 });
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [1, 8]);
});

test("HEY-634: a lease with 3 booked and 6 lent that uses 2.5 is booked all 9 at the next look", () => {
  const made = justStarted(NAMED_LEAST);
  uses(made.world, { cores: 2.5 });
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [9, 0]);
});

test("HEY-634: a --jobs alone, a --min-jobs equal to it, and a caller's own --elastic are booked whole, a suite command too", () => {
  for (const over of KEPT_WHOLE) assertKeptWhole(over);
});

/** What makes {@link NAMED_LEAST} one that is kept whole. */
const KEPT_WHOLE: readonly Partial<Ask>[] = [{ jobs: 8, minJobs: undefined }, { minJobs: 9 }, { jobs: 8, elastic: true }, { jobs: 8, minJobs: undefined, suite: true, wide: true }];

/** The lease of {@link NAMED_LEAST}, as `over` changes it, has all its cores booked after three windows of using one. */
function assertKeptWhole(over: Partial<Ask>): void {
  const made = justStarted({ ...NAMED_LEAST, ...over });
  const { jobs } = leaseOf(made);
  uses(made.world, { cores: 1 });
  looks(made, 3 * WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [jobs, 0], JSON.stringify(over));
}

test("HEY-634: a lease booked at its least whose use cannot be told is booked whole when it is 60 s old", () => {
  const made = justStarted(NAMED_LEAST);
  looks(made, WINDOW_LOOKS - 2);
  assert.deepEqual(bookedAndLent(made), [3, 6], "under 60 s");
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [9, 0]);
});

test("HEY-634: an unmeasured lease takes back only what is free, and the rest as it comes free", () => {
  const made = justStarted(NAMED_LEAST);
  const next = granted(asked(made.desk, { pid: 2, name: "sample", jobs: 8, scope: "agent-org-run-HEY_2-cmd-2.scope" }));
  looks(made, WINDOW_LOOKS);
  assert.deepEqual(bookedAndLent(made), [5, 4]);
  made.desk.release(next.id);
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [9, 0]);
});

test("HEY-634: a lender whose figure came after it was booked whole is watched for 60 s again", () => {
  const made = justStarted(NAMED_LEAST);
  looks(made, WINDOW_LOOKS);
  uses(made.world, { cores: 1 });
  looks(made, WINDOW_LOOKS - 1);
  assert.deepEqual(bookedAndLent(made), [9, 0]);
  looks(made, 1);
  assert.deepEqual(bookedAndLent(made), [3, 6]);
});

/** The desk at the board's first look at what `ask` got, beside `runs` live runs, which hold a core each: no scope is in the sample yet. */
function justStarted(ask: Partial<Ask>, runs = 1): MadeDesk {
  const made = madeUpDesk();
  made.world.runs = runs;
  granted(asked(made.desk, { pid: 1, scope: SCOPE, ...ask }));
  return made;
}

/** A run's command of 12 cores whose own scope is `own` in the sample, and whose tree uses 2 elsewhere. */
function movedCommand(own: Partial<ScopeSample>[]): MadeDesk {
  const made = justStarted({ name: "py-rest" }, 2);
  const { id } = leaseOf(made);
  const scopes = own.map((over) => scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, ...over }));
  made.world.sample = hostSample({ scopes, treeCores: { [id]: 2 } });
  looks(made, WINDOW_LOOKS);
  return made;
}

test("HEY-634: a command that moved itself to a new scope has a use figure and lends", () => {
  const made = movedCommand([]);
  assert.equal(leaseOf(made).asked, undefined);
  assert.deepEqual(figuresOf(made, "atomaut_cores_lease_used"), [2]);
  assert.deepEqual(bookedAndLent(made), [3, 9]);
});

test("HEY-634: a scope that is there and has no figure yet is still unknown", () => {
  const made = movedCommand([{ cores: undefined }]);
  assert.deepEqual(figuresOf(made, "atomaut_cores_lease_used"), []);
  assert.deepEqual(bookedAndLent(made), [12, 0]);
});

/** What is booked to and lent by {@link NAMED_LEAST}, of 8 jobs and `minJobs`, once a suite has started under it. */
function underSuite(minJobs: number): [number, number] {
  const made = justStarted({ ...NAMED_LEAST, jobs: 8, minJobs, wide: true });
  made.desk.suite({ pid: 1, by: {} }, () => {});
  return bookedAndLent(made);
}

test("HEY-634: a suite started under a --min-jobs keeps the larger of that and the suite's least", () => {
  assert.deepEqual([underSuite(6), underSuite(2)], [[6, 2], [3, 5]]);
});

test("HEY-634: a command that named --min-jobs is not also said to keep all its --jobs", () => {
  const made = justStarted(NAMED_LEAST);
  uses(made.world, { cores: 0.9 });
  looks(made, 2 * IDLE_LOOKS);
  assert.deepEqual(idleLeases(made.desk.leases()), []);
});

test("HEY-634: a lease booked again or taken on by a restarted board keeps its loan while its use is not yet told", () => {
  const parked = justStarted({ name: "check", wide: true });
  parked.desk.suite({ pid: 1, by: {} }, () => {});
  const hold = { pid: 1, name: BREAK_CHECK_LEASE, scope: SCOPE, jobs: 8, memoryBytes: 8 * GB, at: 0, ownJobs: true, elastic: { startedJobs: 8, perJobBytes: GB, most: 8, least: 1 } };
  const [held, takenBack, corrected] = [madeUpDesk(), madeUpDesk(), madeUpDesk()];
  assert.ok(held.desk.hold({ pid: 1, name: "reading", scope: SCOPE, jobs: 9, memoryBytes: 9 * GB, at: 0, asked: 9, minJobs: 3 }).ok);
  assert.ok(corrected.desk.hold(hold).ok);
  for (const { desk } of [takenBack, corrected]) desk.share({ ...hold, startedJobs: 8, most: 8, least: 1, perJobBytes: GB, running: 8 });
  const lentAtFirstLook = [parked, held, takenBack, corrected].map((made) => {
    looks(made, 1);
    return leaseOf(made).lent !== undefined;
  });
  assert.deepEqual(lentAtFirstLook, [true, true, true, true]);
});

test("HEY-634: atomaut's own --min-jobs is not recorded as a caller's", () => assert.equal(leaseOf(started(SUITE, 2)).minJobs, undefined));

test("HEY-634: a --min-jobs equal to --jobs changes nothing: the command is still said to keep all its jobs", () => {
  const made = justStarted({ ...NAMED_LEAST, minJobs: 9 });
  uses(made.world, { cores: 1 });
  looks(made, 2 * IDLE_LOOKS);
  assert.equal(idleLeases(made.desk.leases()).length, 1);
});

test("HEY-634: a lender that said no least begins its window anew after a look that could not tell its use", () => {
  const made = justStarted({ name: "sample" });
  const jobs = leaseOf(made).jobs;
  uses(made.world, { cores: 1 });
  looks(made, WINDOW_LOOKS / 2 - 0.5);
  uses(made.world, { cores: undefined });
  looks(made, 1);
  uses(made.world, { cores: 1 });
  looks(made, WINDOW_LOOKS - 1);
  assert.deepEqual(bookedAndLent(made), [jobs, 0]);
});

/** The lease of a new desk that takes on what the holder of `lease` says it has. */
function takenOn(lease: Lease): [number, number] {
  const made = madeUpDesk();
  made.world.runs = 1;
  uses(made.world, { cores: 1 });
  const { name, jobs, memoryBytes, at, asked: named, ownJobs, minJobs, elastic, suite } = lease;
  assert.ok(made.desk.hold({ pid: 1, name, scope: SCOPE, jobs: jobs + (lease.lent ?? 0), memoryBytes, at, asked: named, ownJobs, minJobs, elastic, suite }).ok);
  return bookedAndLent(made);
}

test("HEY-634: a restarted board books an idle lender its least again", () => {
  const [suite, reading] = [leaseOf(lentSuite()), leaseOf(justStarted(NAMED_LEAST))];
  assert.deepEqual([takenOn(suite), takenOn(reading)], [[3, 5], [3, 6]]);
});

test("HEY-634: a restarted board that takes a break check on at its share books it 1, and again once its hold is corrected", () => {
  const ask = { pid: 1, name: BREAK_CHECK_LEASE, scope: SCOPE, at: 0, startedJobs: 8, most: 8, least: 1, perJobBytes: GB, running: 8, jobs: 8, ownJobs: true };
  const made = madeUpDesk();
  made.world.runs = 1;
  assert.equal((made.desk.share(ask) as GivenShare).jobs, 8);
  assert.deepEqual(bookedAndLent(made), [1, 7]);
  const held = madeUpDesk();
  held.world.runs = 1;
  assert.ok(held.desk.hold({ pid: 1, name: BREAK_CHECK_LEASE, scope: SCOPE, jobs: 8, memoryBytes: 8 * GB, at: 0, ownJobs: true, elastic: { startedJobs: 8, perJobBytes: GB, most: 8, least: 1 } }).ok);
  assert.equal((held.desk.share(ask) as GivenShare).jobs, 8);
  assert.deepEqual(bookedAndLent(held), [1, 7]);
});

test("HEY-634: a lease that is parked and booked again as a suite's starts on its least", () => {
  const made = justStarted({ name: "check", wide: true });
  const { jobs } = leaseOf(made);
  made.desk.suite({ pid: 1, by: {} }, () => {});
  assert.deepEqual(bookedAndLent(made), [3, jobs - 3]);
});
