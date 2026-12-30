/** HEY-528: the figures of the free cores that leases could hold, and how long the oldest `could hold` line has stood */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import type { Lease, Look, SmallLease } from "../index.types.ts";
import { CouldHoldWatch, freeCoresCouldHold } from "./could-hold.ts";

const wide = (id: string): Lease => ({ id, unit: null, name: id, jobs: 1, memoryBytes: 8 * GB, pid: 1, at: 0, baselineBytes: 0, elastic: { startedJobs: 1, perJobBytes: GB, most: 8, workers: 8 } });
const fixed = (id: string): Lease => ({ id, unit: null, name: id, jobs: 1, memoryBytes: GB, pid: 1, at: 0, baselineBytes: 0 });

const lookOf = (ledger: Lease[], over: Partial<Look> = {}): Look => ({ sample: hostSample({ availableBytes: 60 * GB }), state: { state: "calm", why: "", quiet: 0 }, ledger, runCores: 0, ...over });

const small = (id: string): SmallLease => ({ id, name: id, unit: null, jobs: 1, heldMinutes: 10, couldHold: 4 });

const couldHoldOn = (ledger: Lease[], over: Partial<Look> = {}) => freeCoresCouldHold(lookOf(ledger, over));

test("HEY-528: each kind could hold no more than the free cores after the reserve", () => {
  const leases = [wide("a"), wide("b"), wide("c"), fixed("d")];
  const taken = { ...fixed("e"), jobs: 6, single: true as const };
  assert.deepEqual(couldHoldOn([...leases, taken]), { wide: 4, fixed: 4 });
  assert.deepEqual(couldHoldOn([wide("a")]), { wide: 7, fixed: 0 });
});

test("HEY-528: nothing is free to hold on a host that is busy, cannot be read, or has a parked lease alone", () => {
  assert.deepEqual(couldHoldOn([wide("a")], { state: { state: "busy", why: "", quiet: 0 } }), { wide: 0, fixed: 0 });
  assert.deepEqual(couldHoldOn([wide("a")], { sample: { at: 0, unavailable: "no /proc", cores: 16, freeBytes: GB } }), { wide: 0, fixed: 0 });
  assert.deepEqual(couldHoldOn([{ ...wide("a"), parked: { jobs: 1, memoryBytes: GB } }]), { wide: 0, fixed: 0 });
});

test("HEY-528: the age of a line starts when it appears, is kept while it stands, and is 0 once it goes", () => {
  const watch = new CouldHoldWatch();
  const look = lookOf([wide("a"), fixed("d")]);
  const seconds = (now: number, ids: string[]) => watch.look({ look, small: ids.map(small), now }).seconds;
  assert.deepEqual(seconds(1000, ["a"]), { wide: 0, fixed: 0 });
  assert.deepEqual(seconds(61_000, ["a", "d"]), { wide: 60, fixed: 0 });
  assert.deepEqual(seconds(121_000, ["d"]), { wide: 0, fixed: 60 });
  assert.deepEqual(seconds(181_000, ["a"]), { wide: 0, fixed: 0 });
});

test("HEY-528: a full host, a one-process lease and a lease at its most can take nothing", () => {
  assert.deepEqual(couldHoldOn([{ ...fixed("e"), jobs: 16 }, wide("a")]), { wide: 0, fixed: 0 });
  assert.deepEqual(couldHoldOn([{ ...fixed("e"), single: true }]), { wide: 0, fixed: 0 });
  assert.deepEqual(couldHoldOn([{ ...wide("a"), jobs: 8 }]), { wide: 0, fixed: 0 });
});

test("HEY-528: the figures of a look say the free cores beside the ages", () => {
  const seen = new CouldHoldWatch().look({ look: lookOf([wide("a")]), small: [], now: 0 });
  assert.deepEqual(seen, { cores: { wide: 7, fixed: 0 }, seconds: { wide: 0, fixed: 0 } });
});

test("HEY-616: a lease with cores on loan could hold none of the free cores, which it does not use", () => {
  assert.deepEqual(couldHoldOn([{ ...fixed("a"), lent: 3 }]), { wide: 0, fixed: 0 });
});
