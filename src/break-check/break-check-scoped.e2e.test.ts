/** HEY-439: faults that never end, each stopped by the limit of its own scope */
import assert from "node:assert/strict";
import { test } from "node:test";

import { liveDependencies } from "../ticket-mode/jobserver/live-dependencies.ts";
import { assertBothStopped, EMPTY, ENDLESS, failedScopesOf, repository } from "./break-check.e2e.test.support.ts";
import { scopeProperties } from "./one-run/limited-run.ts";

const hasScopes = await liveDependencies().canScope(scopeProperties({ memoryBytes: 300 * 1024 * 1024, timeLimitMs: 60_000 }));

test("HEY-439: the same two faults are stopped by their scopes", { skip: !hasScopes && "no systemd scope can be made here" }, async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), liveDependencies().canScope);
  assert.doesNotMatch(report, /No systemd scope/);
  assert.deepEqual(await failedScopesOf(process.pid), [], "a scope its limit ended is not left listed");
});
