/** HEY-526: who is counted, who gives how much, and what `atomaut budget` says of it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import { memoryRoom } from "../budget.ts";
import { madeUpDesk } from "../desk.test.support.ts";
import type { Waiter } from "../desk.types.ts";
import type { Elastic, Lease, ReadLook } from "../index.types.ts";
import { calledBack, calledBy, givingBackOf, givingBackWords } from "./called-back.ts";
import type { Caller, LeaseShape } from "./called-back.types.ts";

/** An elastic lease of `jobs` under `id`, which may go down to `least` (0 for none); `over` changes the lease. */
const lease = (id: string, jobs: number, { least = 1, over = {} }: LeaseShape = {}): Lease => {
  const elastic: Elastic = { startedJobs: jobs, perJobBytes: GB, ...(least !== 0 && { least }) };
  return { id, unit: null, name: "break-check", jobs, memoryBytes: jobs * GB, pid: 10, at: 0, baselineBytes: 0, asked: jobs, elastic, ...over };
};

const fixed = (jobs: number): Lease => ({ id: "fixed", unit: null, name: "other", jobs, memoryBytes: GB, pid: 20, at: 0, baselineBytes: 0, asked: jobs });

/** A calm host of 16 cores, 2 of which the runs hold and 2 of which are kept for short work, with `ledger` leased. */
const look = (...ledger: Lease[]): ReadLook => ({ sample: hostSample(), state: { state: "calm", why: "", quiet: 0 }, ledger, runCores: 2 });

const caller = (label: string, jobs: number, memoryBytes = 0): Caller => ({ label, jobs, memoryBytes });

const most = (read: ReadLook, ...callers: Caller[]): [readonly string[], Record<string, number>] => {
  const called = calledBack(read, callers);
  return [called.waiting, Object.fromEntries(called.most)];
};

test("HEY-526: one caller can take a lease down to its least, and one that needs more is passed over", () => {
  const read = look(lease("a", 8), fixed(6));
  assert.deepEqual(most(read, caller("A", 5)), [["A"], { a: 1 }]);
  assert.deepEqual(most(read, caller("A", 6)), [[], {}]);
  assert.deepEqual(most(read, caller("A", 6), caller("B", 1)), [["B"], { a: 5 }]);
});

test("HEY-526: a lease keeps its least", () => {
  const read = look(lease("a", 8, { least: 4 }), fixed(6));
  assert.deepEqual(most(read, caller("A", 3), caller("B", 1)), [["B"], { a: 5 }]);
});

test("HEY-526: when several wait, a lease keeps at least an equal part of what the givers could hold", () => {
  const read = look(lease("a", 8), fixed(6));
  assert.deepEqual(most(read, caller("A", 1), caller("B", 1)), [["A", "B"], { a: 4 }]);
  assert.deepEqual(most(read, caller("A", 1), caller("B", 3)), [["A", "B"], { a: 2 }]);
  assert.deepEqual(most(read, caller("A", 1), caller("B", 4)), [["A"], { a: 5 }]);
});

test("HEY-526: two checks both give, the larger first and the younger of equals", () => {
  const read = look(lease("a", 8), lease("b", 4, { over: { at: 5 } }), fixed(2));
  assert.deepEqual(most(read, caller("A", 1)), [["A"], { a: 5, b: 4 }]);
  assert.deepEqual(most(read, caller("A", 5)), [["A"], { a: 3, b: 2 }]);
});

test("HEY-526: a lease with no least, and a parked one, give nothing", () => {
  const read = look(lease("a", 8, { least: 0 }), lease("b", 0, { over: { parked: { jobs: 4, memoryBytes: GB } } }), fixed(6));
  assert.deepEqual(most(read, caller("A", 1)), [[], {}]);
});

test("HEY-526: what is free beyond the claims may be grown into", () => {
  const read = look(lease("a", 8), fixed(2));
  assert.deepEqual(most(read, caller("A", 1)), [["A"], { a: 9 }]);
});

test("HEY-658: what two waiting test runs could grow back is counted once, beside what is held already", () => {
  const read = look(lease("a", 8), fixed(6));
  const spare = memoryRoom(read);
  const run = (label: string): Caller => ({ ...caller(label, 1, spare / 4), growBackBytes: spare / 2 });
  assert.deepEqual(most(read, run("A"), run("B"))[0], ["A", "B"]);
  const held = { ...fixed(1), id: "held", memoryBytes: 0, startBytes: spare };
  const beside = look(lease("a", 8), held);
  const room = memoryRoom(beside);
  assert.deepEqual(most(beside, { ...caller("A", 1, room), growBackBytes: spare })[0], ["A"]);
});

test("HEY-658: a caller whose room to grow the givers cannot free is passed over", () => {
  const read = look(lease("a", 8), fixed(6));
  assert.deepEqual(most(read, { ...caller("A", 1), growBackBytes: 100 * GB }), [[], {}]);
});

test("HEY-526: a caller short of memory that the givers cannot free is passed over", () => {
  const read = look(lease("a", 8), fixed(6));
  assert.deepEqual(most(read, caller("A", 1, 100 * GB)), [[], {}]);
});

test("HEY-526: a lease gives back only what its next ask would be cut by, one core or several, to one waiter or more", () => {
  const ledger = [lease("a", 8, { over: { unit: "agent-org-run-A11_1076" } })];
  const called = { most: new Map([["a", 5]]), waiting: ["A11-1046", "A11-1072", "A11-1080"] };
  const [given] = givingBackOf(ledger, called, () => 5);
  assert.equal(givingBackWords(given), "break-check (A11-1076) gives back 3 cores after its running copies: A11-1046 and 2 more wait");
  assert.equal(givingBackWords({ name: "replay", unit: null, cores: 1, caller: "A11-1046", more: 0 }), "replay (a person's shell) gives back 1 core after its running items: A11-1046 waits");
  assert.deepEqual(givingBackOf(ledger, called, () => 8), []);
  assert.deepEqual(givingBackOf(ledger, { most: new Map([["a", 8]]), waiting: ["A"] }, () => 6), []);
});

test("HEY-526: beside a lease that gives, one with no least and a parked one are left as they are", () => {
  const parked = lease("c", 0, { over: { parked: { jobs: 4, memoryBytes: GB } } });
  const read = look(lease("a", 8), lease("b", 4, { least: 0 }), parked, fixed(2));
  assert.deepEqual(most(read, caller("A", 1)), [["A"], { a: 5 }]);
});

test("HEY-526: a core is never taken from a lease at its floor, however large it is", () => {
  const read = look(lease("a", 8, { least: 8 }), lease("b", 4), fixed(2));
  assert.deepEqual(most(read, caller("A", 1)), [["A"], { a: 8, b: 1 }]);
});

test("HEY-526: the line names a service's lease by its service", () => {
  const words = givingBackWords({ name: "replay", unit: null, service: "x.service", cores: 2, caller: "A11-1046", more: 1 });
  assert.equal(words, "replay (x.service) gives back 2 cores after its running items: A11-1046 and 1 more wait");
});

test("HEY-526: an equal part is of exactly what the givers could hold", () => {
  const read = look(lease("a", 8), fixed(7));
  assert.deepEqual(most(read, caller("A", 1), caller("B", 3)), [["A", "B"], { a: 1 }]);
});

test("HEY-526: with the reserve used up, a caller short of memory calls for the cores that free it and no more", () => {
  const read = look(lease("a", 8), fixed(6));
  const needed = memoryRoom(read) + 3 * GB;
  assert.deepEqual(most(read, caller("A", 1, needed)), [["A"], { a: 3 }]);
});

test("HEY-526: a service's lease, and one of a run that is no ticket's, keep their holder's name", () => {
  const called = { most: new Map([["a", 5]]), waiting: ["A"] };
  const [given] = givingBackOf([lease("a", 8, { over: { service: "x.service" } })], called, () => 5);
  assert.equal(given.service, "x.service");
  assert.match(givingBackWords({ name: "replay", unit: "a-board-run", cores: 1, caller: "A", more: 0 }), /^replay \(a-board-run\) gives back/);
});

test("HEY-526: a parked lease that resumes calls for what it had, not for its --min-jobs", () => {
  const read = look(lease("a", 8), fixed(6));
  const waiter = { ask: { pid: 1, name: "suite", jobs: 8, minJobs: 1 }, asker: { unit: null }, service: null, since: 0, resumes: {} } as unknown as Waiter;
  const called = calledBy(read, { rounds: [], waiters: [waiter], now: 60_000, owedTo: () => ({ jobs: 3, memoryBytes: 0 }), peaks: {} });
  assert.deepEqual([...called.most], [...calledBack(read, [caller("suite", 3)]).most]);
});

/** Who a lease that gives back says it waits for, when the ask `replay` of the process `pid` has waited a minute, beside an elastic lease, where process 5 is of a service. */
function callerNamed(pid: number): string | undefined {
  const { desk, world } = madeUpDesk();
  Object.assign(world, { services: { 5: "x.service" } });
  desk.acquire({ pid: 1, name: "check", elastic: true, minJobs: 1 }, () => {});
  desk.acquire({ pid, name: "replay", jobs: 8, wait: true }, () => {});
  Object.assign(world, { now: world.now + 60_000 });
  return desk.givingBack()[0]?.caller;
}

test("HEY-541: a lease that gives back names a waiting ask by its ticket, or by its service", () => {
  assert.deepEqual([callerNamed(2), callerNamed(5)], ["replay (HEY-2)", "replay (x.service)"]);
});

test("HEY-655: a caller short of memory leaves a wide lease of unnamed cores at an equal part for the caller that takes from it", () => {
  const wide = lease("w", 8, { least: 0, over: { name: "eval", asked: undefined, elastic: { startedJobs: 8, perJobBytes: GB, workers: 8 } } });
  const read = look(wide, lease("m", 4, { over: { name: "replay", at: 5 } }));
  const beyondWhatIsFree = memoryRoom(read) + GB;
  assert.deepEqual(most(read, caller("A", 4), caller("B", 1, beyondWhatIsFree)), [["A", "B"], { w: 4, m: 3 }]);
});
