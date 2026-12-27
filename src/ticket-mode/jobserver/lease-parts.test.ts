/** HEY-501: the scopes that are parts of a lease's own */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isPartOfLease } from "./lease-parts.ts";

const LEASE = "agent-org-run-HEY_1-cmd-999.scope";

test("HEY-501: a part is named after the lease's scope, then digits", () => {
  assert.ok(isPartOfLease("agent-org-run-HEY_1-cmd-999123-break-check.scope", LEASE));
  assert.ok(!isPartOfLease(LEASE, LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_1-cmd-999-break-check.scope", LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_1-cmd-888123-break-check.scope", LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_2-cmd-999123-break-check.scope", LEASE));
  assert.ok(!isPartOfLease("agent-org-run-HEY_1-cmd-999123.scope", LEASE));
});
