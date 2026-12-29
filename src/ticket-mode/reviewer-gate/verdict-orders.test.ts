import assert from "node:assert/strict";
import { test } from "node:test";

import { blockingChecks, checksSettledGreen } from "./verdict-orders.ts";

const check = (name: string, status: string, conclusion?: string) => ({ name, status, ...(conclusion !== undefined && { conclusion }) });
const PASSED = check("gate", "COMPLETED", "SUCCESS");

test("checks are green when every one passed, red when one failed, and unknown while one still runs or none is reported", () => {
  assert.equal(checksSettledGreen([PASSED]), true);
  assert.equal(checksSettledGreen([PASSED, check("sweep", "COMPLETED", "FAILURE")]), false);
  assert.equal(checksSettledGreen([PASSED, check("sweep", "IN_PROGRESS")]), null, "a running check has no answer yet");
  assert.equal(checksSettledGreen([]), null, "no checks at all is not a pass");
});

test("only the required checks block, and an unreadable required list counts every check", () => {
  const rollup = [{ name: "sweep" }, { name: "gate" }];
  assert.deepEqual(blockingChecks(rollup, ["gate"]), [{ name: "gate" }]);
  assert.deepEqual(blockingChecks(rollup, null), rollup, "fail open: an unreadable list must never silence a red check");
});
