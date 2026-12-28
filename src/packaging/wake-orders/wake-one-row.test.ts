/**
 * #2407: what `readSpareCycles` makes of a line it cannot read. `row-claim`'s half of ONE INSTANCE, ONE ROW is `row-claim-one-row.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { readSpareCycles } from "../../wake/session-endings.ts";

test("#2407 (3): an unreadable ledger line is a failed cycle WITH rows, so it is a reset and not a legacy line to skip", () => {
  const single = JSON.stringify({ role: "worker-4", row: 1, at: 1, rows: [1], clean: true, why: "x" });
  const read = readSpareCycles("x", (() => `${single}\n${single}\n{corrupt\n${single}\n`) as never);
  assert.equal(read.length, 4);
  assert.deepEqual(read[2].rows, [], "the placeholder has an account -- an empty, failed one");
  assert.equal(read[2].clean, false, "so the clean lines either side of it do not bridge it");
});
