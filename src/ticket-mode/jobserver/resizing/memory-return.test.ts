/** HEY-525: what a lease that gave memory back is said to be able to hold */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "../desk.test.support.ts";
import type { MadeDesk } from "../desk.test.support.types.ts";
import type { Ask, Lease } from "../index.types.ts";
import { couldHoldOf } from "./elastic.ts";

const GB = 1024 ** 3;

test("HEY-525: a lease that gave memory back is said to hold what fits by what it is allowed, not by what it has used so far", () => {
  const { desk, world } = madeUpDesk();
  const hold = { pid: 1, name: "tests", jobs: 2, memoryBytes: 0.4 * GB, allowedBytes: 16 * GB, at: 0 };
  desk.hold({ ...hold, givesBack: true });
  desk.sweep();
  world.now += 700_000;
  desk.sweep();
  assert.equal(desk.small()[0].couldHold, 4);
});

const SCOPE = `${UNIT_A}-cmd-9.scope`;
const MINUTE = 60_000;
const tenths = (bytes: number): number => Math.round((bytes / GB) * 10) / 10;

/** A desk that has granted `over`, asked for in a scope by a client that caps by what it is allowed. */
function running(over: Partial<Ask> = {}): MadeDesk {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, name: "eval", scope: SCOPE, capsApart: true, ...over });
  return made;
}

/** A look at `made`, a `minutes` later, with the command's scope using `gigabytes`; what its lease then books and may use. */
function looked(made: MadeDesk, gigabytes: number, minutes = 1): number[] {
  const scopes = [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: gigabytes * GB })];
  Object.assign(made.world, { sample: hostSample({ scopes }), now: made.world.now + minutes * MINUTE });
  made.desk.sweep();
  const [{ memoryBytes, allowedBytes = memoryBytes }] = made.desk.leases() as [Lease];
  return [tenths(memoryBytes), tenths(allowedBytes)];
}

test("HEY-658: memory a command named goes back once three minutes are watched and not before, under a limit that stays", () => {
  const made = running({ memoryBytes: 8 * GB });
  const watched = [0, 1, 1].map((minutes) => looked(made, 0.4, minutes));
  assert.deepEqual(watched, [[8, 8], [8, 8], [8, 8]]);
  assert.deepEqual([1, 1].map((minutes) => looked(made, 0.4, minutes)), [[4.5, 8], [2.7, 8]]);
  assert.deepEqual(looked(made, 5, 0), [6, 8]);
});

test("HEY-658: a named lease is said to hold what fits by what it booked until some has gone back", () => {
  const { desk, world } = madeUpDesk();
  const hold = { pid: 1, name: "tests", jobs: 2, memoryBytes: 2 * GB, allowedBytes: 16 * GB, at: 0 };
  desk.hold({ ...hold, givesBack: true, namedMemory: true });
  desk.sweep();
  world.now += 700_000;
  desk.sweep();
  assert.equal(desk.small()[0].couldHold, 12);
});

test("HEY-658: a named lease from which some has gone back is said to hold what fits by what it named", () => {
  const named: Lease = { id: "lease-1", unit: null, name: "tests", jobs: 2, memoryBytes: 2 * GB, allowedBytes: 16 * GB, pid: 1, at: 0, baselineBytes: 0, givesBack: true, namedMemory: true };
  const read = { sample: hostSample({ availableBytes: 40 * GB }), state: null, ledger: [named], runCores: 0 };
  assert.deepEqual([couldHoldOf(named, read), couldHoldOf({ ...named, startBytes: 2 * GB }, read)], [14, 6]);
});

test("HEY-658: a single command and a test run that named their memory give it back too", () => {
  const kinds: Partial<Ask>[] = [{ single: true }, { wide: true, jobs: 2 }];
  const booked = kinds.map((over) => {
    const made = running({ memoryBytes: 8 * GB, ...over });
    return [0, 1, 1, 1].map((minutes) => looked(made, 0.4, minutes)).at(-1);
  });
  assert.deepEqual(booked, [[4.5, 8], [4.5, 8]]);
});

test("HEY-658: a lease with no scope, a detached one and an elastic one that named their memory keep their booking", () => {
  const kinds: Partial<Ask>[] = [{ scope: undefined }, { detached: true }, { elastic: true, jobs: 4 }];
  const booked = kinds.map((over) => {
    const made = running({ memoryBytes: 8 * GB, ...over });
    return [0, 1, 1, 1, 1, 1].map((minutes) => looked(made, 0.4, minutes)).at(-1);
  });
  assert.deepEqual(booked, [[8, 8], [8, 8], [8, 8]]);
});

test("HEY-658: a named command taken on again by hold gives back once it has been watched again", () => {
  const made = madeUpDesk();
  made.desk.hold({ pid: 1, name: "eval", scope: SCOPE, jobs: 1, memoryBytes: 8 * GB, at: 0, givesBack: true, namedMemory: true });
  assert.deepEqual([0, 1, 1].map((minutes) => looked(made, 0.4, minutes)), [[8, 8], [8, 8], [8, 8]]);
  assert.deepEqual(looked(made, 0.4, 1), [4.5, 8]);
});

test("HEY-658: a check booked under its limit is booked up at the next look with no memory free", () => {
  const made = madeUpDesk();
  made.world.peaks = { "cmd:sw": [2.6, 2.6, 4.4].map((gigabytes) => ({ memoryBytes: gigabytes * GB, cores: 1, at: 0, jobs: 2 })) };
  asked(made.desk, { pid: 1, name: "sw", scope: SCOPE, capsApart: true, wide: true, jobs: 2, minJobs: 2 });
  const granted = present(made.desk.leases()[0], "the check's lease");
  assert.equal(tenths(granted.memoryBytes), 3.1);
  const scopes = [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: 4.4 * GB })];
  Object.assign(made.world, { sample: hostSample({ availableBytes: 0, scopes }) });
  made.desk.sweep();
  const [{ memoryBytes, allowedBytes }] = made.desk.leases() as [Lease];
  assert.deepEqual([tenths(memoryBytes), tenths(present(allowedBytes, "its limit")), made.world.stopped], [5.3, 5.3, []]);
});
