/** HEY-528: the lease the desk makes from what a holder says keeps all of it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import type { DeskSeams } from "../desk.types.ts";
import type { HoldAsk, ShareAsk } from "../index.types.ts";
import { heldLease, madeAgain } from "./desk-leases.ts";
import type { Maker } from "./desk-leases.types.ts";

const UNIT = "agent-org-run-HEY_1";

const seams = {
  look: () => ({ sample: hostSample(), state: null, runs: 0 }),
  peaks: () => ({}),
  unitOf: (pid: number) => (pid === 1 ? UNIT : null),
  serviceOf: () => "big.service",
  now: () => 500,
  newId: () => "l1",
} as unknown as DeskSeams;
const maker: Maker = { seams, ledger: [] };

const HELD: HoldAsk = { pid: 1, name: "suite", command: "o/r:.:abc", scope: "s.scope", jobs: 3, memoryBytes: 2 * GB, allowedBytes: 4 * GB, at: 7, asked: 5, single: true, givesBack: true, baselineBytes: 9 };

test("HEY-528: a lease put back keeps everything its holder says, and who it is", () => {
  assert.deepEqual(heldLease(maker, HELD), {
    id: "l1", unit: UNIT, name: "suite", jobs: 3, memoryBytes: 2 * GB, allowedBytes: 4 * GB, pid: 1, at: 7, baselineBytes: 9, command: "o/r:.:abc", asked: 5, single: true, scope: "s.scope", givesBack: true,
  });
});

test("HEY-528: a holder in no run is told apart by its service", () => {
  const { unit, service } = heldLease(maker, { ...HELD, pid: 2 });
  assert.deepEqual([unit, service], [null, "big.service"]);
});

const SHARED: ShareAsk = { pid: 1, name: "replay", command: "o/r:.:def", scope: "s.scope", at: 11, startedJobs: 2, most: 6, least: 1, perJobBytes: GB, allowedPerJobBytes: 2 * GB, running: 3 };

test("HEY-528: a lease made again from a share holds what runs, and keeps its figures", () => {
  assert.deepEqual(madeAgain(maker, SHARED), {
    id: "l1", unit: UNIT, name: "replay", jobs: 3, memoryBytes: 3 * GB, allowedBytes: 6 * GB, pid: 1, at: 11, baselineBytes: 0, command: "o/r:.:def", asked: 6, scope: "s.scope",
    elastic: { startedJobs: 2, perJobBytes: GB, allowedPerJobBytes: 2 * GB, most: 6, least: 1 },
  });
});

test("HEY-528: on a host that cannot be read it holds no fewer than it started with", () => {
  const unread = { seams: { ...seams, look: () => ({ sample: { at: 0, unavailable: "no /proc", cores: 16, freeBytes: GB }, state: null, runs: 0 }) } as unknown as DeskSeams, ledger: [] };
  assert.equal(madeAgain(unread, { ...SHARED, running: 1 }).jobs, 2);
  assert.equal(madeAgain(maker, { ...SHARED, running: 1 }).jobs, 1);
});
