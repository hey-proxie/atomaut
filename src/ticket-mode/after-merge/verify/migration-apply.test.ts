import assert from "node:assert/strict";
import { test } from "node:test";

import { check, fileOf, NOW } from "../verify.test.support.ts";
import { giveToAgent } from "./migration-apply.ts";

test("A11-302: a check the pass did not answer is given to an agent, keeping what the line says to quote, and never left on the session", () => {
  const file = fileOf(check("A11-1#1"), check("A11-2#1", { evidence: "quote the status line" }), check("A11-3#1", { runner: "agent" }));
  const given = giveToAgent(file, ["A11-1#1", "A11-2#1", "A11-3#1", "A11-9#9"], NOW);
  assert.deepEqual([given.checks["A11-1#1"].runner, given.checks["A11-1#1"].evidence, given.checks["A11-1#1"].migrated], ["agent", "do what the line says and quote what you saw", { from: "session", at: NOW }]);
  assert.equal(given.checks["A11-2#1"].evidence, "quote the status line");
  assert.equal(given.checks["A11-3#1"], file.checks["A11-3#1"]);
});
