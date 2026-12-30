/** A11-500: which of the repair flags the entry point refuses. That it refuses before it reads or writes anything is shown by one real start in `host-check-fix-entry.e2e.test.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { repairFlagsRefusal } from "../../host-units/host-check/host-finding-repairs.ts";

test("A11-500: `--fix` or `--dry-run` with `--json` or `--install`, and `--dry-run` alone, are each refused with a reason", () => {
  for (const commandArguments of [["--json", "--fix"], ["--install", "--dry-run"], ["--dry-run"]]) {
    assert.match(repairFlagsRefusal(commandArguments) ?? "", /cannot go with|is a mode of the repairs/, commandArguments.join(" "));
  }
});
