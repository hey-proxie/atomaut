/** HEY-501: the scopes that are parts of a lease's own */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import type { Lease } from "../index.types.ts";
import { isPartOfLease } from "./lease-parts.ts";
import { freeMemory, holderBytes } from "./ledger.ts";

const LEASE = "agent-org-run-HEY_1-cmd-999.scope";

test("HEY-501: a part is named after the lease's scope, then digits", () => {
  assert.ok(isPartOfLease("agent-org-run-HEY_1-cmd-999123-break-check.scope", LEASE));
  assert.ok(!isPartOfLease(LEASE, LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_1-cmd-999-break-check.scope", LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_1-cmd-888123-break-check.scope", LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_2-cmd-999123-break-check.scope", LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_1-cmd-999123.scope", LEASE));
});

test("HEY-501: the memory a part uses is what its lease reserved, and not the run's beside it", () => {
  const unit = "agent-org-run-HEY_1";
  const held: Lease = { id: "l", unit, name: "break-check", jobs: 2, memoryBytes: 4 * GB, pid: 2, at: 0, baselineBytes: 0, scope: LEASE };
  const own = scopeSample({ unit, scope: LEASE, bytes: GB });
  const part = scopeSample({ unit, scope: "agent-org-run-HEY_1-cmd-999123-break-check.scope", bytes: 2 * GB });
  const sample = hostSample({ scopes: [own, part] });
  assert.equal(holderBytes([held], sample, unit), 0);
  assert.equal(freeMemory([held], sample), freeMemory([], sample) - GB);
});
