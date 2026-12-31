/** HEY-528: a wide lease starts all its workers on the cores that are free, the board resizes it at each look, and its memory never follows its cores */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { admit } from "../host-pressure/admission.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { fullJobs } from "./booking/ledger.ts";
import { asked, madeUpDesk, UNIT_A, UNIT_B } from "./desk.test.support.ts";
import type { MadeDesk, World } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Started } from "./desk-wide.test.types.ts";
import type { Ask, Lease } from "./index.types.ts";

const MINUTE = 60_000;
const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

/** A fixed lease of `jobs` on `desk` for process 2, as one that already runs. */
const holdOther = (desk: Desk, jobs: number): Lease => {
  const held = desk.hold({ pid: 2, name: "other", jobs, memoryBytes: GB, at: 0 });
  assert.ok(held.ok);
  return held.lease;
};

/** The wide ask of process 1: 6 workers that may start on 1 core, with `over` in place of what it names. */
const wideAsk = (over: Partial<Ask> = {}) => ({ pid: 1, name: "suite", jobs: 6, minJobs: 1, scope: SCOPE, wide: true, ...over });

const leaseOf = (desk: Desk, pid = 1): Lease => present(desk.leases().find((lease) => lease.pid === pid), "the lease of the given process");

/** Look at the host of `world` with `desk`, then again once it has been calm long enough to grow. */
function calmLooks({ desk, world }: MadeDesk): void {
  desk.sweep();
  later(world, MINUTE);
  desk.sweep();
}

/** `ms` pass on the host of `world`. */
const later = (world: World, ms: number): void => void Object.assign(world, { now: world.now + ms });

/** A desk whose other lease holds all but `free` of the cores that may be leased, with the wide lease started beside it, `over` in place of what its ask names. */
function started(free = 1, over?: Partial<Ask>): Started {
  const made = madeUpDesk();
  const other = holdOther(made.desk, 12 - free);
  return { ...made, other, lease: granted(asked(made.desk, wideAsk(over))) };
}

const pressured = (world: World): void => void Object.assign(world, { state: { state: "pressure", why: "memory is stalling", quiet: 0 } });

test("HEY-528: a wide lease starts on the free cores with the memory of all its workers", () => {
  const { lease } = started(1);
  assert.deepEqual([lease.jobs, lease.mostJobs, present(lease.elastic, "the elastic part of the wide lease").workers, present(lease.elastic, "the elastic part of the wide lease").startedJobs], [1, 6, 6, 1]);
  assert.equal(lease.allowedBytes ?? lease.memoryBytes, 6 * GB);
});

test("HEY-528: a wide lease grows at a look with no ask from its holder, not before 60 s of calm, and never past its workers", () => {
  const { desk, world, other } = started(1);
  desk.release(other.id);
  desk.sweep();
  world.now += MINUTE - 1;
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 1);
  world.now += 1;
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 6);
});

test("HEY-528: growing, giving back, pressure, parking and coming back after a restart never change the memory of a wide lease", () => {
  const made = started(1);
  const { desk, world, other, lease } = made;
  const memory = [lease.memoryBytes, lease.allowedBytes];
  const assertSame = (): void => assert.deepEqual([leaseOf(desk).memoryBytes, leaseOf(desk).allowedBytes], memory);
  desk.release(other.id);
  calmLooks(made);
  assert.equal(leaseOf(desk).jobs, 6);
  assertSame();
  world.starts = [{ key: "A11-1046", jobs: 11 }];
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 1);
  assertSame();
  world.starts = [];
  calmLooks(made);
  pressured(world);
  desk.sweep();
  assertSame();
  desk.park(1, {});
  desk.sweep();
  assert.equal(leaseOf(desk).memoryBytes, 0);
});

test("HEY-528: a lease put back after a restart has the cores it started with, its workers and its memory, and grows again", () => {
  const { lease } = started(2);
  const restarted = madeUpDesk();
  const { pid, name, scope, jobs, memoryBytes, allowedBytes, at, asked, elastic } = lease;
  const held = restarted.desk.hold({ pid, name, scope, jobs, memoryBytes, allowedBytes, at, asked, elastic });
  assert.ok(held.ok);
  assert.deepEqual([held.lease.jobs, held.lease.mostJobs, held.lease.recalled], [2, 6, undefined]);
  calmLooks(restarted);
  assert.deepEqual([leaseOf(restarted.desk).jobs, leaseOf(restarted.desk).memoryBytes], [6, memoryBytes]);
});

test("HEY-528: the workers are never more than the free memory held at the start", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 9 * GB });
  const lease = granted(asked(desk, wideAsk({ jobs: 12 })));
  assert.ok(present(present(lease.elastic, "the elastic part of the wide lease").workers, "the worker count of the elastic lease") < 12 && present(present(lease.elastic, "the elastic part of the wide lease").workers, "the worker count of the elastic lease") >= 1, String(present(lease.elastic, "the elastic part of the wide lease").workers));
  assert.ok(lease.memoryBytes <= 9 * GB);
});

test("HEY-528: with no --jobs the workers are the larger of the cores free and half the host's, and the cores are those free", () => {
  const { desk } = madeUpDesk();
  holdOther(desk, 9);
  const lease = granted(asked(desk, wideAsk({ jobs: undefined, minJobs: undefined })));
  assert.deepEqual([lease.jobs, present(lease.elastic, "the elastic part of the wide lease").workers, present(lease.elastic, "the elastic part of the wide lease").most], [3, 8, 8]);
});

test("HEY-528: a wide lease that started at 6 with --min-jobs=1 goes down by what a waiting round needs at the next look", () => {
  const { desk, world, lease } = started(6);
  assert.equal(lease.jobs, 6);
  world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, cores: 6 })] });
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 6, "busy, so booked all it was told it holds (HEY-634)");
  world.starts = [{ key: "A11-1046", jobs: 3 }];
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 3);
  assert.equal(desk.calledRounds(), 1);
  world.starts = [];
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 3, "the floor does not lift it back before the host has been calm");
});

test("HEY-528: a round starts at once on the cores a wide lease grew by", () => {
  const made = started(1);
  const { desk, world, other } = made;
  desk.release(other.id);
  calmLooks(made);
  holdOther(desk, 8);
  const admission = admit({ role: "round", keys: ["run:round:atomaut"] }, { sample: world.sample, state: world.state, ledger: desk.leases(), peaks: world.peaks, runs: world.runs }, { runs: world.runs, claims: [] });
  assert.ok("start" in admission, JSON.stringify(admission));
});

test("HEY-528: an ask takes back what a wide lease grew by, not below its start, and is served in the same look", () => {
  const made = started(1, { minJobs: undefined, jobs: undefined });
  const { desk, world, other } = made;
  assert.equal(leaseOf(desk).jobs, 1);
  desk.release(other.id);
  calmLooks(made);
  assert.equal(leaseOf(desk).jobs, 8);
  holdOther(desk, 4);
  const ask = asked(desk, { pid: 3, name: "reading", jobs: 4, wait: true });
  assert.equal(present(ask.answers.at(-1), "the last answer to the reading ask").ok, false);
  world.now += 1;
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 4);
  assert.equal(granted(ask).jobs, 4);
});

test("HEY-528: on a busy host and under pressure a wide lease keeps its start", () => {
  const { desk, world } = started(2);
  const heldWhile = (state: "busy" | "pressure"): number => {
    Object.assign(world, { state: { state, why: "stalling", quiet: 0 } });
    desk.sweep();
    return fullJobs(leaseOf(desk));
  };
  assert.deepEqual([heldWhile("busy"), heldWhile("pressure")], [2, 2]);
});

test("HEY-528: a filled ticket's wide lease does not grow while another ask waits", () => {
  const made = started(1);
  const { desk, world, other } = made;
  world.filled = [UNIT_A];
  world.units[3] = UNIT_B;
  asked(desk, { pid: 3, name: "large", jobs: 13, minJobs: 13, wait: true });
  desk.release(other.id);
  calmLooks(made);
  assert.equal(leaseOf(desk).jobs, 1);
});

test("HEY-528: two wide leases share what is free evenly", () => {
  const made = madeUpDesk();
  for (const pid of [1, 3]) made.desk.hold({ pid, name: "suite", jobs: 1, memoryBytes: 10 * GB, at: 0, elastic: { startedJobs: 1, perJobBytes: GB, most: 10, workers: 10 } });
  calmLooks(made);
  assert.deepEqual([leaseOf(made.desk, 1).jobs, leaseOf(made.desk, 3).jobs], [6, 6]);
});

test("HEY-528: a parked wide lease is left alone, and resumes on what it started with and all of its memory", () => {
  const made = started(1);
  const { desk, other, lease } = made;
  desk.release(other.id);
  calmLooks(made);
  const parker = {};
  assert.ok(desk.park(1, parker));
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, 0);
  desk.unpark(1, parker);
  assert.deepEqual([leaseOf(desk).jobs, leaseOf(desk).memoryBytes], [1, lease.memoryBytes]);
});

test("HEY-528: share for a wide lease is refused as fixed", () => {
  const { desk, lease } = started(1);
  const { pid, name, at, elastic } = lease;
  const answer = desk.share({ pid, name, at, startedJobs: 1, perJobBytes: present(elastic, "the elastic part of the wide lease").perJobBytes, running: 1 });
  assert.deepEqual(answer, { ok: false, reason: "the lease of process 1 is fixed" });
});

test("HEY-528: a round that no lease can satisfy calls nothing, so free cores stay shared", () => {
  const { desk, world } = started(6);
  world.starts = [{ key: "A11-1046", jobs: 15 }];
  assert.equal(desk.calledRounds(), 0);
});

test("HEY-528: a round that both a filled run's lease and another's serve counts once", () => {
  const { desk, world } = madeUpDesk();
  world.filled = [UNIT_B];
  world.units[3] = UNIT_B;
  for (const pid of [1, 3]) desk.hold({ pid, name: "suite", jobs: 7, memoryBytes: GB, at: 0, elastic: { startedJobs: 7, perJobBytes: GB, most: 7, least: 1, workers: 7 } });
  world.starts = [{ key: "A11-1046", jobs: 2 }];
  assert.equal(desk.calledRounds(), 1);
});

test("HEY-528: for an ask short of memory, the cores come from the elastic lease beside a wide one, which frees memory with them", () => {
  const { desk, world } = madeUpDesk();
  world.units[3] = UNIT_A;
  desk.hold({ pid: 1, name: "suite", jobs: 6, memoryBytes: 8 * GB, at: 0, elastic: { startedJobs: 1, perJobBytes: GB, most: 8, least: 1, workers: 8 } });
  desk.hold({ pid: 3, name: "replay", jobs: 6, memoryBytes: 6 * GB, at: 0, elastic: { startedJobs: 1, perJobBytes: GB } });
  asked(desk, { pid: 2, name: "large", jobs: 8, minJobs: 8, memoryBytes: 24 * GB, wait: true });
  const share = desk.share({ pid: 3, name: "replay", at: 0, startedJobs: 1, perJobBytes: GB, running: 6 });
  assert.ok(share.ok);
  assert.equal(share.jobs, 2);
});
