/** HEY-143: a lease holds back its tokens, and the part of its memory that its holder does not use yet */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import type { Lease } from "../index.types.ts";
import { freeMemory, freeTokens, holderBytes, leaseBytes } from "./ledger.ts";

const UNIT = "agent-org-run-HEY_1";

const lease = (over: Partial<Lease>): Lease => ({ id: "a", unit: UNIT, name: "suite", jobs: 1, memoryBytes: 4 * GB, pid: 7, at: 0, baselineBytes: 0, ...over });

test("HEY-143: an empty ledger on a quiet host leaves a token for every core but the live runs', and all of MemAvailable", () => {
  assert.equal(freeTokens([], hostSample(), 0), 16);
  assert.equal(freeTokens([], hostSample(), 3), 13);
  assert.equal(freeMemory([], hostSample()), 24 * GB);
});

test("HEY-143: leased jobs take tokens, never below none", () => {
  assert.equal(freeTokens([lease({ jobs: 5 }), lease({ id: "b", jobs: 4 })], hostSample(), 2), 5);
  assert.equal(freeTokens([lease({ jobs: 20 })], hostSample(), 0), 0);
});

test("HEY-143: a scoped lease holds back what its own scope does not use yet", () => {
  const scoped = lease({ scope: "c.scope" });
  assert.equal(freeMemory([scoped], hostSample()), 20 * GB);
  const three = hostSample({ scopes: [scopeSample({ unit: UNIT, scope: "c.scope", bytes: 3 * GB })] });
  assert.equal(freeMemory([scoped], three), 23 * GB);
  const six = hostSample({ scopes: [scopeSample({ unit: UNIT, scope: "c.scope", bytes: 6 * GB })] });
  assert.equal(freeMemory([scoped], six), 24 * GB);
});

test("HEY-143: a lease with no scope holds back what its holder has not grown by since it was given", () => {
  const held = [lease({ memoryBytes: 4 * GB, baselineBytes: 2 * GB }), lease({ id: "b", memoryBytes: GB, baselineBytes: 3 * GB })];
  const using = (bytes: number) => hostSample({ scopes: [scopeSample({ unit: UNIT, scope: "run.scope", bytes: bytes })] });
  assert.equal(freeMemory(held, using(2 * GB)), 19 * GB);
  assert.equal(freeMemory(held, using(5 * GB)), 22 * GB);
  assert.equal(freeMemory(held, using(GB)), 19 * GB);
  assert.equal(freeMemory([lease({ unit: null, memoryBytes: 2 * GB })], hostSample()), 22 * GB);
});

test("HEY-143: what a holder uses leaves out the scopes that leases name", () => {
  const sample = hostSample({ scopes: [scopeSample({ unit: UNIT, scope: "run.scope", bytes: 10 }), scopeSample({ unit: UNIT, scope: "c.scope", bytes: 100 }), scopeSample({ unit: "agent-org-run-HEY_2", scope: "o.scope", bytes: 1000 })] });
  assert.equal(holderBytes([lease({ scope: "c.scope" })], sample, UNIT), 10);
});

test("HEY-143: free memory is never below none", () => {
  assert.equal(freeMemory([lease({ scope: "c.scope", memoryBytes: 100 * GB })], hostSample()), 0);
});

test("HEY-584: a person's shell lease holds back only what its tree does not use, and the whole when that is not seen", () => {
  const shell = lease({ unit: null, memoryBytes: 10 * GB });
  const free = (leaseUses?: Parameters<typeof hostSample>[0]) => freeMemory([shell], hostSample(leaseUses));
  const unheld = freeMemory([], hostSample());
  assert.equal(unheld - free({ leaseUses: { a: { holder: { bytes: 3 * GB, swapBytes: 0 }, outside: { bytes: 5 * GB, swapBytes: 0 }, cpu: [], isElsewhere: true } } }), 2 * GB);
  assert.equal(unheld - free({ leaseUses: { a: { unread: true } } }), 10 * GB);
  assert.equal(unheld - free(), 10 * GB);
});

test("HEY-584: a scoped lease counts its tree beside its scope, and holds back the whole when the tree is unread", () => {
  const scoped = lease({ scope: `${UNIT}-cmd-1.scope`, memoryBytes: 10 * GB });
  const scopes = [scopeSample({ unit: UNIT, scope: `${UNIT}-cmd-1.scope`, bytes: GB })];
  const unheld = freeMemory([], hostSample());
  assert.equal(unheld - freeMemory([scoped], hostSample({ scopes, leaseUses: { a: { holder: { bytes: 0, swapBytes: 0 }, outside: { bytes: 7 * GB, swapBytes: 0 }, cpu: [], isElsewhere: true } } })), 2 * GB);
  assert.equal(unheld - freeMemory([scoped], hostSample({ scopes, leaseUses: { a: { unread: true } } })), 10 * GB);
});

test("HEY-584: a lease of whose tree only the run's own scope holds anything is not seen to use 0", () => {
  const none = { bytes: 0, swapBytes: 0 };
  const use = { holder: none, outside: none, cpu: [], isElsewhere: false, inRun: { bytes: GB, swapBytes: 0 }, isRunOnly: true as const };
  assert.equal(leaseBytes({ id: "l1", scope: undefined }, { scopes: [], leaseUses: { l1: use } }), null);
});

test("HEY-584: what a run's or a service's tree holds outside its holder's cgroup counts as used of what it booked", () => {
  const use = { a: { holder: { bytes: 3 * GB, swapBytes: 0 }, outside: { bytes: 3 * GB, swapBytes: 0 }, cpu: [], isElsewhere: true } };
  const unheld = freeMemory([], hostSample());
  assert.equal(unheld - freeMemory([lease({})], hostSample({ leaseUses: use })), GB);
  const served = lease({ unit: null, service: "x.service" });
  assert.equal(unheld - freeMemory([served], hostSample({ leaseUses: use })), GB);
});
