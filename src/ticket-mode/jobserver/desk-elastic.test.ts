/** HEY-291: an elastic lease grows on a calm host and gives cores back, what it grew by is lent, and a restarted desk takes it back on */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { freeMemory, freeTokens } from "./booking/ledger.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { World } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Lease, ShareAsk } from "./index.types.ts";

const BUSY = { state: "busy", why: "load", quiet: 0 } as const;
const CALM = { state: "calm", why: "nothing is stalling", quiet: 0 } as const;

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

/** What the holder of `lease` asks with `running` items under way, with `over` in place of what it names. */
const askOf = (lease: Lease, running: number, over: Partial<ShareAsk> = {}): ShareAsk => {
  const { pid, name, at, elastic } = lease;
  return { pid, name, at, startedJobs: present(elastic, "the elastic part of the given lease").startedJobs, perJobBytes: present(elastic, "the elastic part of the given lease").perJobBytes, running, ...over };
};

const share = (desk: Desk, ask: ShareAsk): number => {
  const answer = desk.share(ask);
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.jobs;
};

const jobsOf = (desk: Desk): number[] => desk.leases().map((lease) => lease.jobs);

/** The same, once the fixed lease ended and the elastic one grew on the calm host. */
function grown() {
  const made = startedBusy();
  made.desk.release(made.fixed.id);
  settle(made.desk, made.world);
  assert.equal(share(made.desk, askOf(made.elastic, 3)), 12);
  return made;
}

/** A busy host where a fixed lease of 6 stands, and an elastic one of process 1 that started beside it. */
function startedBusy() {
  const made = madeUpDesk();
  made.world.state = BUSY;
  const fixed = granted(asked(made.desk, { pid: 2, jobs: 6 }));
  const elastic = granted(asked(made.desk, { pid: 1, name: "replay", jobs: 14, memoryBytes: 14 * GB, elastic: true }));
  return { ...made, fixed, elastic };
}

/** Turn the host of `world` calm, and let `desk` see a minute of it. */
function settle(desk: Desk, world: World): void {
  Object.assign(world, { state: CALM });
  desk.sweep();
  Object.assign(world, { now: world.now + 60_000 });
}

test("HEY-291: a lease granted on a busy host grows once the host has been calm for a minute, and shrinks when it is busy", () => {
  const { desk, world, fixed, elastic } = startedBusy();
  assert.equal(elastic.jobs, 3);
  desk.release(fixed.id);
  world.state = CALM;
  desk.sweep();
  world.now += 59_000;
  assert.equal(share(desk, askOf(elastic, 2)), 3);
  world.now += 1000;
  assert.equal(share(desk, askOf(elastic, 2)), 12);
  assert.deepEqual([jobsOf(desk), desk.leases()[0].memoryBytes], [[12], 12 * GB]);
  world.state = BUSY;
  assert.equal(share(desk, askOf(elastic, 2)), 6);
  assert.deepEqual([jobsOf(desk), desk.leases()[0].memoryBytes], [[6], 6 * GB]);
});

test("HEY-291: calm that is broken starts its minute again", () => {
  const { desk, world, fixed, elastic } = startedBusy();
  desk.release(fixed.id);
  settle(desk, world);
  world.state = BUSY;
  desk.sweep();
  world.state = CALM;
  desk.sweep();
  assert.equal(share(desk, askOf(elastic, 2)), 3);
});

test("HEY-291: an elastic ask starts with what is free now, and does not wait for all of its --jobs or refuse more than the cores", () => {
  const { desk } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, jobs: 64, elastic: true, wait: true }));
  assert.deepEqual([lease.jobs, lease.asked, lease.elastic], [12, 64, { startedJobs: 12, perJobBytes: GB, most: 64 }]);
});

test("HEY-291: two elastic leases come to 6 each, and one that can use 2 leaves the other 10", () => {
  const { desk, world } = madeUpDesk();
  const first = granted(asked(desk, { pid: 1, elastic: true }));
  const second = granted(asked(desk, { pid: 2, elastic: true }));
  assert.deepEqual(jobsOf(desk), [12, 1]);
  settle(desk, world);
  assert.equal(share(desk, askOf(first, 2)), 6);
  assert.equal(share(desk, askOf(second, 1)), 6);
  assert.equal(share(desk, askOf(second, 1, { jobs: 2 })), 2);
  assert.equal(share(desk, askOf(first, 2)), 10);
});

test("HEY-291: --jobs on share never raises the most past the --jobs the run asked for", () => {
  const { desk, world } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, jobs: 4, elastic: true }));
  settle(desk, world);
  assert.equal(share(desk, askOf(lease, 0, { jobs: 40 })), 4);
});

test("HEY-291: growth stops at the memory floor and the reserve, and a host under its floor answers 1", () => {
  const { desk, world, fixed, elastic } = startedBusy();
  desk.release(fixed.id);
  world.sample = hostSample({ availableBytes: FLOOR + 8 * GB });
  settle(desk, world);
  assert.equal(share(desk, askOf(elastic, 3)), 6);
  assert.equal(freeMemory(desk.leases(), world.sample as ReturnType<typeof hostSample>), 2 * GB);
  world.sample = hostSample({ availableBytes: FLOOR - GB });
  assert.equal(share(desk, askOf(elastic, 0)), 1);
});

test("HEY-291: cores that short work takes are given back, and the reserve stands again", () => {
  const { desk, world, elastic } = grown();
  world.runs = 5;
  assert.equal(share(desk, askOf(elastic, 3)), 9);
  assert.equal(freeTokens(desk.leases(), world.sample as ReturnType<typeof hostSample>, world.runs), 2);
});

test("HEY-291: under pressure it is told 1, and the ledger holds the items still under way until they end", () => {
  const { desk, world, elastic } = grown();
  world.state = { state: "pressure", why: "memory some 12.0%", quiet: 0 };
  assert.equal(share(desk, askOf(elastic, 8)), 1);
  assert.deepEqual(jobsOf(desk), [8]);
  assert.equal(share(desk, askOf(elastic, 0)), 1);
  assert.deepEqual(jobsOf(desk), [1]);
});

test("HEY-291: a host that cannot be read leaves a lease as it is", () => {
  const { desk, world, elastic } = grown();
  world.sample = { at: 0, unavailable: "no PSI", cores: 16, freeBytes: GB };
  assert.equal(share(desk, askOf(elastic, 0)), 12);
});

test("HEY-291: an ask that waits for CPU is owed lent jobs, and is served when the elastic lease next asks", () => {
  const { desk, elastic } = grown();
  const waiting = asked(desk, { pid: 2, jobs: 4, wait: true });
  assert.equal(waiting.answers.length, 1);
  assert.equal(share(desk, askOf(elastic, 3)), 8);
  assert.equal(granted(waiting).jobs, 4);
  assert.deepEqual(jobsOf(desk), [8, 4]);
});

test("HEY-291: an ask too large for what is lent is owed nothing", () => {
  const { desk, elastic } = grown();
  asked(desk, { pid: 2, jobs: 13, wait: true });
  assert.equal(share(desk, askOf(elastic, 3)), 12);
});

test("HEY-291: a fixed lease, and a process that is gone, are refused", () => {
  const { desk, world } = madeUpDesk();
  const fixed = granted(asked(desk, { pid: 1, jobs: 2 }));
  const ask = { pid: 1, name: fixed.name, at: 0, startedJobs: 2, perJobBytes: GB, running: 1 };
  assert.deepEqual(desk.share(ask), { ok: false, reason: "the lease of process 1 is fixed" });
  world.dead.add(7);
  assert.deepEqual(desk.share({ ...ask, pid: 7 }), { ok: false, reason: "no process 7" });
});

test("HEY-291: a desk that holds no lease for a live process takes it back on with what runs, and drops it once the process is gone", () => {
  const { desk, world } = madeUpDesk();
  const ask = { pid: 1, name: "replay", at: 5, startedJobs: 2, perJobBytes: GB, most: 9, running: 5, scope: "s.scope" };
  assert.equal(share(desk, ask), 5);
  const [lease] = desk.leases();
  assert.deepEqual([lease.unit, lease.jobs, lease.memoryBytes, lease.at, lease.scope, lease.asked], [UNIT_A, 5, 5 * GB, 5, "s.scope", 9]);
  world.dead.add(1);
  desk.sweep();
  assert.deepEqual(desk.leases(), []);
});

test("HEY-291: a retaken lease with nothing running holds one job", () => {
  const { desk } = madeUpDesk();
  share(desk, { pid: 1, name: "replay", at: 5, startedJobs: 2, perJobBytes: GB, running: 0 });
  assert.deepEqual(jobsOf(desk), [1]);
});

test("HEY-291: an ask that waits for the memory a grown lease holds is owed the jobs that free it, and is served", () => {
  const { desk, world, fixed, elastic } = startedBusy();
  desk.release(fixed.id);
  world.sample = hostSample({ availableBytes: FLOOR + 14 * GB });
  settle(desk, world);
  assert.equal(share(desk, askOf(elastic, 3)), 12);
  const waiting = asked(desk, { pid: 2, jobs: 4, memoryBytes: 8 * GB, wait: true });
  assert.equal(present(waiting.answers.at(-1), "the last answer to the waiting ask").ok, false);
  assert.equal(share(desk, askOf(elastic, 3)), 4);
  assert.equal(granted(waiting).jobs, 4);
});

test("HEY-291: growth counts a lease that was granted less memory than its job takes", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: FLOOR + 3 * GB });
  world.peaks = { "cmd:replay": [{ memoryBytes: 5 * GB, cores: 1, at: 0, jobs: 1 }] };
  const lease = granted(asked(desk, { pid: 1, name: "replay", elastic: true }));
  assert.ok(lease.memoryBytes < present(lease.elastic, "the elastic part of the granted lease").perJobBytes);
  world.sample = hostSample({ availableBytes: FLOOR + 14 * GB });
  settle(desk, world);
  assert.equal(share(desk, askOf(lease, 0)), 2);
});

test("HEY-291: a lease retaken on a host that cannot be read keeps what it started with", () => {
  const { desk, world } = madeUpDesk();
  world.sample = { at: 0, unavailable: "no PSI", cores: 16, freeBytes: GB };
  assert.equal(share(desk, { pid: 1, name: "replay", at: 5, startedJobs: 8, perJobBytes: GB, running: 0 }), 8);
});

/** An elastic lease of 1 job beside a fixed one of 11 that has ended, ten minutes on a calm host: the desk, and the lease. */
function smallAndOld() {
  const made = madeUpDesk();
  const other = granted(asked(made.desk, { pid: 2, jobs: 11 }));
  const elastic = granted(asked(made.desk, { pid: 1, name: "break-check", jobs: 4, elastic: true }));
  made.desk.release(other.id);
  made.desk.sweep();
  made.world.now += 600_000;
  return { ...made, elastic };
}

const listed = (desk: Desk): Array<[string, number]> => desk.small().map(({ name, couldHold }) => [name, couldHold]);

test("HEY-508: an elastic lease is said to could hold more until its holder next asks", () => {
  const { desk, elastic } = smallAndOld();
  assert.deepEqual(listed(desk), [["break-check", 4]]);
  assert.equal(share(desk, askOf(elastic, 0)), 4);
  assert.deepEqual(listed(desk), []);
});

test("HEY-508: cores kept for an ask that waits are not said to be there for an elastic lease", () => {
  const { desk, world } = smallAndOld();
  assert.equal(present(asked(desk, { pid: 3, jobs: 12, wait: true }).answers.at(-1), "the last answer to the twelve-job ask").ok, false);
  assert.deepEqual(listed(desk), [["break-check", 4]]);
  world.now += 600_000;
  assert.deepEqual(listed(desk), []);
});

test("HEY-508: cores owed to an ask that waits are not said to be there for an elastic lease", () => {
  const { desk } = smallAndOld();
  share(desk, { pid: 2, name: "replay", at: 5, startedJobs: 1, perJobBytes: GB, running: 8 });
  assert.deepEqual(listed(desk), [["break-check", 4]]);
  assert.equal(present(asked(desk, { pid: 3, jobs: 10, wait: true }).answers.at(-1), "the last answer to the ten-job ask").ok, false);
  assert.deepEqual(listed(desk), []);
});

test("HEY-508: a fixed lease in the same place is still listed", () => {
  const { desk, world } = madeUpDesk();
  const other = granted(asked(desk, { pid: 2, jobs: 11 }));
  granted(asked(desk, { pid: 1, name: "replay", jobs: 4, minJobs: 1 }));
  desk.release(other.id);
  desk.sweep();
  world.now += 600_000;
  assert.deepEqual(listed(desk), [["replay", 4]]);
});
