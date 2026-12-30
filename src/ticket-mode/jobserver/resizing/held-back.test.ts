/** HEY-501: the leases their CPU quota holds back */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, scopeSample } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";
import type { Lease } from "../index.types.ts";
import { heldBackLeases, heldBackWords } from "./held-back.ts";

const UNIT = "agent-org-run-A11_1065";
const OWN = `${UNIT}-cmd-9.scope`;
const PART = `${UNIT}-cmd-912-break-check.scope`;
const lease = (over: Partial<Lease> = {}): Lease => ({ id: "l", unit: UNIT, name: "break-check", jobs: 4, memoryBytes: GB, pid: 2, at: 0, baselineBytes: 0, scope: OWN, ...over });
const scope = (name: string, throttledShare: number, quota?: number) => scopeSample({ unit: UNIT, scope: name, bytes: GB, throttledShare, ...(quota !== undefined && { quota }) });

test("HEY-501: a lease throttled in half of its periods or more is named with its own scope's quota", () => {
  const held = heldBackLeases([lease()], [scope(OWN, 0.5, 2)]);
  assert.deepEqual(held, [{ name: "break-check", unit: UNIT, cores: 2 }]);
  assert.equal(heldBackWords(held[0]), `break-check (${UNIT}) is held back by its CPU quota of 2 cores`);
});

test("HEY-501: a lease whose part is throttled is named with the lease's jobs", () => {
  assert.deepEqual(heldBackLeases([lease()], [scope(OWN, 0, 5), scope(PART, 0.9, 1)]), [{ name: "break-check", unit: UNIT, cores: 4 }]);
});

test("HEY-501: one rarely throttled, one with no figure or no scope, and another command's throttled scope name nothing", () => {
  assert.deepEqual(heldBackLeases([lease()], [scope(OWN, 0.49, 1), scope(`${UNIT}-cmd-8.scope`, 1, 1)]), []);
  assert.deepEqual(heldBackLeases([lease()], [scopeSample({ unit: UNIT, scope: OWN, bytes: GB, cores: 1, quota: 1 })]), []);
  assert.deepEqual(heldBackLeases([lease({ scope: undefined })], [scope(OWN, 1, 1)]), []);
});

test("HEY-501: a service's lease of one core is named by the service", () => {
  const [held] = heldBackLeases([lease({ unit: null, service: "board.service", jobs: 1 })], [scope(OWN, 1)]);
  assert.equal(heldBackWords(held), "break-check (board.service) is held back by its CPU quota of 1 core");
});

test("HEY-501: the desk names none on a host that cannot be read", () => {
  const { desk, world } = madeUpDesk();
  asked(desk, { pid: 1, name: "break-check", jobs: 1, scope: OWN });
  world.sample = { at: 0, unavailable: "no PSI", cores: 8, freeBytes: GB };
  assert.deepEqual(desk.heldBack(), []);
});
