/**
 * END TO END: the ticket-only host shape, moved by `doctor --fix` and then read by `doctor` (A11-144). The agents shape is in `migrate-host-shapes.e2e.test.ts`.
 */
import { test } from "node:test";

import { TICKET_ONLY_FILE } from "./host-shapes.test.support.ts";
import { assertFixLeavesNoAlias } from "./migrate-host-doctor.test.support.ts";

test("A11-144: doctor --fix, then doctor, on a copy of the ticket-only shape leaves no alias row", () => {
  assertFixLeavesNoAlias("ticket-only", TICKET_ONLY_FILE);
});
