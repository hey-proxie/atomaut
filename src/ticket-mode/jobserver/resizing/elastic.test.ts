/** HEY-291: a lease is listed as holding too little only when every condition holds */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import type { Lease } from "../index.types.ts";
import { shareNow, smallLeases } from "./elastic.ts";
import type { SeenOptions, SmallSeen } from "./elastic.types.ts";

const LEASE: Lease = { id: "a", unit: "agent-org-run-HEY_1", name: "replay", jobs: 3, memoryBytes: 3 * GB, pid: 1, at: 0, baselineBytes: 0 };
const CALM = { state: "calm", why: "", quiet: 0 } as const;

const seen = ({ lease = {}, over = {}, look = {} }: SeenOptions = {}): SmallSeen => ({
  look: { sample: hostSample(), state: CALM, ledger: [{ ...LEASE, ...lease }], runCores: 2, ...look },
  settled: true,
  now: 600_000,
  owed: 0,
  kept: false,
  ...over,
});

const couldHold = (each: SmallSeen): number[] => smallLeases(each).map((lease) => lease.couldHold);

test("HEY-291: a lease ten minutes old on a settled calm host that could hold far more is listed", () => {
  assert.deepEqual(smallLeases(seen()), [{ id: "a", name: "replay", unit: "agent-org-run-HEY_1", jobs: 3, heldMinutes: 10, couldHold: 12 }]);
});

test("HEY-291: a lease younger than ten minutes is not listed", () => {
  assert.deepEqual(couldHold(seen({ over: { now: 599_999 } })), []);
});

test("HEY-291: none is listed before the calm has settled, on a host no longer calm, or on one that cannot be read", () => {
  assert.deepEqual(couldHold(seen({ over: { settled: false } })), []);
  assert.deepEqual(couldHold(seen({ look: { state: { state: "busy", why: "load", quiet: 0 } } })), []);
  assert.deepEqual(couldHold(seen({ look: { sample: { at: 0, unavailable: "no PSI", cores: 16, freeBytes: GB } } })), []);
});

test("HEY-291: a single process's lease is never listed", () => {
  assert.deepEqual(couldHold(seen({ lease: { single: true } })), []);
});

test("HEY-291: what it could hold is no more than it asked for", () => {
  assert.deepEqual([couldHold(seen({ lease: { asked: 3 } })), couldHold(seen({ lease: { asked: 7 } }))], [[], [7]]);
});

test("HEY-291: it must be able to hold twice its jobs, and two more", () => {
  assert.deepEqual([couldHold(seen({ lease: { asked: 5 } })), couldHold(seen({ lease: { asked: 6 } }))], [[], [6]]);
  const one = { jobs: 1, memoryBytes: GB };
  assert.deepEqual([couldHold(seen({ lease: { ...one, asked: 2 } })), couldHold(seen({ lease: { ...one, asked: 3 } }))], [[], [3]]);
});

test("HEY-291: what it could hold is bounded by the memory free", () => {
  const sample = hostSample({ availableBytes: 4 * GB + 3 * GB + 2 * GB + 4 * GB });
  assert.deepEqual(couldHold(seen({ look: { sample } })), [7]);
});

test("HEY-291: what it could hold is no more than it can use from now on", () => {
  const elastic = { startedJobs: 3, perJobBytes: GB, most: 3 };
  assert.deepEqual(couldHold(seen({ lease: { asked: 14, elastic } })), []);
});

test("HEY-655: a lease is told the first ask that takes from it, not the first that waits", () => {
  const lease = { ...LEASE, elastic: { startedJobs: 3, perJobBytes: GB } };
  const called = { most: new Map([["a", 2]]), waiting: ["HEY-9", "check"], askers: new Map([["a", ["check"]]]) };
  const look = { sample: hostSample(), state: CALM, ledger: [lease], runCores: 2 };
  assert.deepEqual(shareNow({ lease, look, owed: 0, settled: true, called }), { jobs: 2, reason: "cores are called back: check waits" });
});
