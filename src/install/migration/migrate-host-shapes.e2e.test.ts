/**
 * END TO END: the agents host shape, moved by `doctor --fix` and then read by `doctor` (A11-144). The ticket-only shape is in `migrate-host-ticket-only.e2e.test.ts`.
 */
import { test } from "node:test";

import { AGENTS_HOST } from "./host-shapes.test.support.ts";
import { assertFixLeavesNoAlias } from "./migrate-host-doctor.test.support.ts";

test("A11-144: doctor --fix, then doctor, on a copy of each host shape leaves no alias row, on this branch's own code", () => {
  assertFixLeavesNoAlias("agents", AGENTS_HOST);
});
