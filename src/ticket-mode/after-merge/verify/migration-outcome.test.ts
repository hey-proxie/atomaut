import assert from "node:assert/strict";
import { test } from "node:test";

import { ENTRIES } from "../verify.test.support.ts";
import type { MigrationEntry } from "../verify.types.ts";
import { migrationOf } from "./migration-outcome.ts";

test("A11-302: a migration outcome is read entry by entry under the plan check's own rules, and one bad entry refuses the outcome, naming it", () => {
  const read = migrationOf(ENTRIES);
  assert.ok(Array.isArray(read));
  assert.deepEqual((read as MigrationEntry[]).map((entry) => ("superseded" in entry ? [entry.id, "superseded", entry.superseded] : [entry.id, entry.planned.runner, entry.planned.evidence])), [
    ["A11-294#1", "board", "the run log, quoted if a run was lost"], ["A11-225#1", "agent", "run the command on the host and quote its steps"], ["A11-233#1", "person", "the person's choice, recorded on the ticket"],
    ["A11-186#1", "superseded", "the laptop is not in use, so its onboarding is not run"],
  ]);
  const bad = (entry: Record<string, unknown>) => String(migrationOf({ kind: "migrated", checks: [entry] }));
  assert.match(bad({ id: "A11-1#1", runner: "session", evidence: "x" }), /A11-1#1" has the runner "session", which is no runner/);
  assert.match(bad({ id: "A11-1#1", runner: "Chairman session", evidence: "x" }), /names the chairman's session in its runner/);
  assert.match(bad({ id: "A11-1#1", runner: "agent", evidence: "the Chairman session reads the log" }), /names the chairman's session in its evidence/);
  assert.match(bad({ id: "A11-1#1", runner: "person", evidence: "x" }), /names no escalation item/);
  assert.match(bad({ id: "A11-1#1", runner: "board", evidence: "x" }), /observe spec is missing/);
  assert.match(bad({ id: "A11-1#1", runner: "board", observe: "run-log finished", evidence: "x" }), /needs `Pass: absent \| present`/);
  assert.match(bad({ id: "A11-1#1", runner: "board", observe: "doctor here node", pass: "present", window: "7d" }), /needs its evidence on one line/);
  assert.match(bad({ id: "A11-1#1", runner: "superseded" }), /superseded and its reason is refused/);
  assert.match(bad({ id: "one", runner: "agent", evidence: "x" }), /has no check id such as A11-12#1/);
  assert.match(String(migrationOf({ kind: "migrated", checks: [] })), /lists its checks/);
});
