/** HEY-655: a lease of `budget acquire`, and one a break check runs inside, keeps its cores: it takes at most half beside another ticket, and is named as one that cannot give them back */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Ask, Lease } from "./index.types.ts";

const KEPT: readonly Partial<Ask>[] = [{ detached: true }, { runsBreakCheck: true }];

/** A host of 16 cores, 13 of which can be leased, where process 3 is in a service outside every run and `runs` tickets are at work. */
function host(runs: number): MadeDesk {
  const made = madeUpDesk();
  made.world.runs = runs;
  made.world.services = { 3: "atomaut-ticket-HEY_654-eval-calibrate.service" };
  return made;
}

/** The lease `desk` gives process 3 for what `over` adds to an ask that names no cores. */
function taken(desk: Desk, over: Partial<Ask> = {}): Lease {
  const answer = asked(desk, { pid: 3, name: "eval-calibrate", ...over }).answers.at(-1);
  assert.ok(answer?.ok, JSON.stringify(answer));
  return answer.lease;
}

/** Have `made` look at its host every 5 seconds for `ms`. */
function looks(made: MadeDesk, ms: number): void {
  const { desk, world } = made;
  for (let passed = 0; passed < ms; passed += 5000) {
    world.now += 5000;
    desk.sweep();
  }
}

test("HEY-655: beside another ticket at work, a lease that would keep its cores takes no more than half of the host's", () => {
  assert.deepEqual(KEPT.map((over) => taken(host(1).desk, over).jobs), [8, 8]);
});

test("HEY-655: on an idle host it takes all that is free, and so does one that names its jobs beside another ticket", () => {
  assert.deepEqual(KEPT.map((over) => taken(host(0).desk, over).jobs), [14, 14]);
  assert.equal(taken(host(1).desk, { detached: true, jobs: 13 }).jobs, 13);
});

test("HEY-655: the run a lease is of is no other ticket's", () => {
  const made = host(1);
  assert.equal(taken(made.desk, { pid: 1, detached: true }).jobs, 13);
});

test("HEY-655: a lease a break check runs inside gives no cores to a check, and the check is told it cannot give them back", () => {
  const made = host(0);
  assert.equal(taken(made.desk, { runsBreakCheck: true }).jobs, 14);
  const waiting = asked(made.desk, { pid: 1, name: "check-changed", jobs: 3, wait: true });
  looks(made, 600_000);
  assert.deepEqual([waiting.answers.at(-1)?.ok, made.desk.leases()[0].jobs, present(made.desk.waiting()[0].holder, "the holder").isKeeping], [false, 14, true]);
});

test("HEY-655: a lease told of its break check after it gave cores keeps what it holds then, and is never given them back", () => {
  const made = host(1);
  taken(made.desk, { scope: "atomaut-cmd-1.scope" });
  const waiting = asked(made.desk, { pid: 1, name: "check-changed", jobs: 3, wait: true });
  looks(made, 115_000);
  assert.equal(waiting.answers.at(-1)?.ok, true);
  made.world.runs = 0;
  assert.equal(made.desk.keepCores(3), 10);
  assert.equal(made.desk.keepCores(3), 10);
  looks(made, 600_000);
  assert.equal(made.desk.leases().find((each) => each.pid === 3)?.jobs, 10);
});

test("HEY-655: a lease that named its jobs, one of budget acquire and a process with none are left as they are", () => {
  const made = host(0);
  taken(made.desk, { jobs: 4 });
  asked(made.desk, { pid: 2, name: "held", jobs: 2, detached: true });
  assert.deepEqual([made.desk.keepCores(3), made.desk.keepCores(2), made.desk.keepCores(9), made.desk.leases().map(({ coresUsed }) => coresUsed)], [null, null, null, [undefined, undefined]]);
});

test("HEY-655: a share put back with no admission check keeps its cores only where its command runs a break check", () => {
  const { desk } = madeUpDesk();
  const held = { name: "verify", jobs: 5, memoryBytes: 1024 ** 3, at: 0 };
  desk.hold({ ...held, pid: 1, runsBreakCheck: true });
  desk.hold({ ...held, pid: 2, wasFixed: true });
  assert.deepEqual(desk.leases().map(({ coresUsed }) => coresUsed), [{ jobs: 5, hasParts: true }, { jobs: 5, wasFixed: true }]);
});

test("HEY-655: a parked lease and a break check's own are left as they are", () => {
  const made = host(0);
  taken(made.desk, { name: "break-check" });
  asked(made.desk, { pid: 2, name: "parked", jobs: undefined });
  made.desk.park(2, {});
  assert.deepEqual([made.desk.keepCores(3), made.desk.keepCores(2)], [null, null]);
});

test("HEY-655: on a host that cannot be read, no lease is cut to half", () => {
  const readable = host(0);
  const unreadable = host(1);
  for (const { world } of [readable, unreadable]) world.sample = { at: 0, unavailable: "no /proc", cores: 2, freeBytes: 16 * 1024 ** 3 };
  assert.equal(taken(unreadable.desk, { detached: true }).jobs, taken(readable.desk, { detached: true }).jobs);
});

test("HEY-655: a lease cut to half keeps all the memory its caller named", () => {
  const lease = taken(host(1).desk, { detached: true, memoryBytes: 8 * 1024 ** 3 });
  assert.deepEqual([lease.jobs, lease.memoryBytes], [8, 8 * 1024 ** 3]);
});

test("HEY-655: a break check that a script starts leaves its lease no more than half the host's cores beside another ticket, and all of them on an idle host", () => {
  const [beside, idle] = [host(0), host(0)];
  for (const { desk } of [beside, idle]) taken(desk);
  beside.world.runs = 1;
  assert.deepEqual([beside.desk.keepCores(3), beside.desk.leases()[0].jobs, idle.desk.keepCores(3)], [8, 8, 14]);
});

test("HEY-655: a lease known at its start to run a break check, on an idle host, is not cut when another ticket arrives", () => {
  const made = host(0);
  taken(made.desk, { runsBreakCheck: true });
  made.world.runs = 1;
  assert.equal(made.desk.keepCores(3), 14);
});
