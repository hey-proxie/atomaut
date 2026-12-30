/** HEY-525: an ask that waits for memory is told who holds what it does not use */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB } from "../../host-pressure/samples.test.support.ts";
import type { Lease, WaitingAsk } from "../index.types.ts";
import { unusedBookings } from "../resizing/memory-return.ts";
import { waitingLine } from "./waiting.ts";

const leaseOf = (name: string, booked: number, peak?: number): Lease => ({ id: name, unit: null, name, jobs: 1, memoryBytes: booked * GB, pid: 1, at: 0, baselineBytes: 0, ...(peak !== undefined && { peakBytes: peak * GB }) });

const WAITING: WaitingAsk = { name: "reading", unit: "agent-org-run-A11_1052", jobs: 1, since: 0, waitedMs: 60_000, reason: "waits for memory: needs about 1.0 GB, 0.1 GB free" };

test("HEY-525: the line of an ask that waits names who booked what it has not used", () => {
  const unused = unusedBookings([leaseOf("control-src-tests", 9.3, 0.4)]);
  assert.equal(waitingLine({ ...WAITING, unused }), "waiting: reading (agent-org-run-A11_1052) asked for 1 job 1 min ago: waits for memory: needs about 1.0 GB, 0.1 GB free; control-src-tests has booked 9.3 GB and used at most 0.4 GB");
});

test("HEY-525: the three largest gaps are named, none under 1 GB and none that was never seen", () => {
  const ledger = [leaseOf("two", 3, 1), leaseOf("under", 1.5, 0.6), leaseOf("four", 5, 1), leaseOf("unseen", 9), leaseOf("one", 2, 1), leaseOf("three", 4, 1)];
  assert.deepEqual(unusedBookings(ledger).map(({ name }) => name), ["four", "three", "two"]);
  assert.deepEqual(unusedBookings([leaseOf("under", 1.5, 0.6), leaseOf("unseen", 9)]), []);
});

test("HEY-525: a lease that booked exactly 1 GB more than it used is named", () => {
  assert.deepEqual(unusedBookings([leaseOf("edge", 1.5, 0.5)]).map(({ name }) => name), ["edge"]);
});
