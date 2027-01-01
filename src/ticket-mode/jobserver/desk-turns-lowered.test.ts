/** HEY-560: a suite keeps its turn when the leases that would end free its memory, what they could grow back to included */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import type { Judging, Waiter } from "./desk.types.ts";
import { heldBackFor } from "./desk/desk-turns.ts";
import type { Lease } from "./index.types.ts";
import { SUITE_PASSED_MS } from "./waiting/suite-asks.ts";

/** A suite that waits since `since` to book the lease of the process `pid` again, with 8 GB. */
const suite = (pid: number, since: number): Waiter => ({ ask: { pid, name: "sw", suite: true }, asker: { unit: null, pid }, reply: () => true, since, service: null, patience: { from: since, passedAt: since }, resumes: { id: String(pid), wanted: { jobs: 1, memoryBytes: 8 * GB } } });

/** A lease of a process that does not wait, lowered to 2 GB from the 12 it started at. */
const lowered: Lease = { id: "3", unit: null, name: "other", jobs: 1, memoryBytes: 2 * GB, startBytes: 12 * GB, pid: 3, at: 0, baselineBytes: 0 };

test("HEY-560: a later suite is held behind one whose memory the end of a lowered lease would free", () => {
  const [first, later] = [suite(1, 0), suite(2, 1)];
  const look = { ledger: [lowered], sample: hostSample({ availableBytes: FLOOR + 11 * GB }), state: null, runCores: 0 };
  const judging: Judging = {
    look: () => look,
    now: () => SUITE_PASSED_MS + 1,
    runs: () => 0, peaks: () => ({}),
    waiters: () => [first, later],
    ledger: () => look.ledger,
    asks: () => ({ waiters: [first, later], ledger: look.ledger, isFilled: () => false, canStart: () => true }),
  };
  assert.match(heldBackFor(judging, later) ?? "", /waits its turn behind sw/);
});
