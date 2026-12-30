/** HEY-560: what each lease has booked and what its scope uses, as `atomaut budget` and the routes say it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lease } from "../../board-figures/budget-figures.test.support.ts";
import type { HostSample, Sample } from "../../host-pressure/sample.types.ts";
import { GB, hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import { bookedLine, leaseMemory, usedCoresOf } from "./lease-memory.ts";
import { leaseBytes } from "./ledger.ts";

const sample = hostSample({ scopes: [
  scopeSample({ unit: "u", scope: "run-cmd-1.scope", bytes: GB }),
  scopeSample({ unit: "u", scope: "run-cmd-2.scope", bytes: GB }),
  scopeSample({ unit: "u", scope: "run-cmd-21-break-check.scope", bytes: 2 * GB }),
] });

const usedBy = (over: Parameters<typeof lease>[0], by: Sample = sample) => leaseMemory([lease(over)], by);

test("HEY-560: a lease with a scope says what it booked and what that scope holds", () => {
  assert.deepEqual(usedBy({ scope: "run-cmd-1.scope", memoryBytes: 2 * GB }), [{ name: "build", unit: "u", bookedBytes: 2 * GB, usedBytes: GB }]);
});

test("HEY-560: a scope with parts is counted with them, and a service is named", () => {
  assert.deepEqual(usedBy({ scope: "run-cmd-2.scope", service: "x.service", memoryBytes: 4 * GB }), [{ name: "build", unit: "u", service: "x.service", bookedBytes: 4 * GB, usedBytes: 3 * GB }]);
});

test("HEY-560: no use is said, never 0, for a lease with no scope, one not seen and a host that cannot be read", () => {
  const unseen = [{ name: "build", unit: "u", bookedBytes: 1000 }];
  assert.deepEqual(usedBy({}), unseen);
  assert.deepEqual(usedBy({ scope: "gone.scope" }), unseen);
  assert.deepEqual(usedBy({ scope: "run-cmd-1.scope" }, { at: 0, unavailable: "no /proc", cores: 16, freeBytes: GB }), unseen);
});

test("HEY-560: a parked lease books nothing and is left out", () => {
  assert.deepEqual(usedBy({ scope: "run-cmd-1.scope", parked: { jobs: 2, memoryBytes: GB } }), []);
});

test("HEY-560: the line of a lease says what it booked and what it uses, or that the use is not seen", () => {
  const booked = { name: "check:changed", unit: "agent-org-run-HEY_548", bookedBytes: 2.6 * GB };
  assert.equal(bookedLine({ ...booked, usedBytes: 2 * GB }), "booked: check:changed (agent-org-run-HEY_548) 2.6 GB, uses 2.0 GB");
  assert.equal(bookedLine({ ...booked, unit: null }), "booked: check:changed (a person's shell) 2.6 GB, use not seen");
  assert.equal(bookedLine({ ...booked, unit: null, service: "x.service" }), "booked: check:changed (x.service) 2.6 GB, use not seen");
});

test("HEY-610: a run's lease with no scope that only its run's scopes hold shows what its processes hold there, which the ledger still leaves to the run", () => {
  const tree = { holder: { bytes: 0, swapBytes: 0 }, outside: { bytes: GB, swapBytes: 0 }, cpu: [], isElsewhere: true, inRun: { bytes: 2 * GB, swapBytes: 0 }, isRunOnly: true as const };
  const seen: Sample = { ...sample, leaseUses: { a: { ...tree, outside: { bytes: 0, swapBytes: 0 } }, b: { ...tree, isRunOnly: undefined } } as never };
  assert.deepEqual(usedBy({ id: "a" }, seen).map((each) => each.usedBytes), [2 * GB]);
  assert.deepEqual(usedBy({ id: "b" }, seen).map((each) => each.usedBytes), [GB]);
  assert.equal(leaseBytes({ id: "a" }, seen as HostSample), null);
});

const busy = hostSample({ scopes: [
  scopeSample({ unit: "u", scope: "run-cmd-2.scope", bytes: GB, cores: 1 }),
  scopeSample({ unit: "u", scope: "run-cmd-21-break-check.scope", bytes: GB, cores: 2 }),
  scopeSample({ unit: "u", scope: "run-cmd-3.scope", bytes: GB }),
] });

const coresOf = (scope: string | undefined, treeCores?: number | "unseen"): number | undefined =>
  usedCoresOf({ id: "a", scope }, { ...busy, ...(treeCores !== undefined && { treeCores: { a: treeCores } }) }).usedCores;

test("HEY-603: the cores of a lease are those of its scope, its parts and its tree elsewhere", () => {
  assert.equal(coresOf("run-cmd-2.scope"), 3);
  assert.equal(coresOf("run-cmd-2.scope", 4), 7);
});

test("HEY-603: a lease with no scope is answered from its tree alone, and one whose scope has no figure has none", () => {
  assert.equal(coresOf(undefined, 4), 4);
  assert.equal(coresOf(undefined, 0), 0);
  assert.equal(coresOf(undefined), undefined);
  assert.equal(coresOf("run-cmd-3.scope", 4), undefined);
});

test("HEY-603: CPU time that cannot be told is never 0", () => {
  assert.deepEqual(usedCoresOf({ id: "a", scope: "run-cmd-2.scope" }, { ...busy, treeCores: { a: "unseen" } }), {});
  assert.equal(coresOf(undefined, "unseen"), undefined);
});
