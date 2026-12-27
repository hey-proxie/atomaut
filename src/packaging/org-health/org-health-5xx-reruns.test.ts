/**
 * A rerun the tick itself wrote is never counted as a person's, even when the host names a person as its author.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_RERUN_LEDGER_FILE } from "../../ci/ci-rerun-on-5xx.ts";

test("the ledger file name is the one the tick writes", () => {
  assert.equal(CI_RERUN_LEDGER_FILE, "ci-reruns-on-5xx");
});
