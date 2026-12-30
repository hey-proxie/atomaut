/** HEY-552: a lease that a `resume` booked while a suite waited to book it is marked a suite's */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lease } from "../board-figures/budget-figures.test.support.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import type { Waiter } from "./desk.types.ts";
import type { ResumedAsk } from "./desk/desk-suites.test.types.ts";
import { markedResumed } from "./desk/desk-suites.ts";
import type { Lease } from "./index.types.ts";

/** The marked leases for a waiter that asks, as a `suite` or not, to book the lease `id` again, on a ledger of `held`. */
function marked(held: Partial<Lease>, { suite = true, id = "l1" }: ResumedAsk = {}): Lease[] {
  const waiter = { ask: { pid: 1, name: "build", suite }, resumes: { id } } as unknown as Waiter;
  const ledger = [lease({ id: "l0", suite: 1 }), lease({ jobs: 4, ...held })];
  return markedResumed(waiter, { sample: hostSample(), state: null, ledger, runCores: 0 });
}

test("HEY-552: the lease a suite asks to book again is marked a suite's when a resume has booked it", () => {
  const [found, ...more] = marked({});
  assert.deepEqual([found.id, found.suite === undefined, more.length], ["l1", false, 0]);
});

test("HEY-552: nothing is marked for an ask that is no suite's, a lease that is gone, one still parked or one already marked", () => {
  assert.deepEqual(marked({}, { suite: false }), []);
  assert.deepEqual(marked({}, { id: "gone" }), []);
  assert.deepEqual(marked({ parked: { jobs: 4, memoryBytes: 1 } }), []);
  assert.deepEqual(marked({ suite: 2 }), []);
});
