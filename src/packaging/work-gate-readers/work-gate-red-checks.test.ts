/**
 * The work gate under holds, on a11ign's own checkout: a red check that can block the merge wakes its session, a hold answers a red pull request only from its own holder (#2993, #2935), and a held pull request at the cap is escalated or not as its holder warrants (#2400).
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { SKIP_FIXTURE } from "./work-gate-readers-fixture.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { HOLD_RED_JOBS } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { forgetActivation } from "../../plugins/active.ts";
beforeEach(() => forgetRefusedReads());
afterEach(() => forgetActivation());

test("HOLD_RED_JOBS names the jobs ci.yml defines, so the exemption cannot go stale on a rename", { skip: SKIP_FIXTURE }, () => {
  const ci = readFileSync(join(HOME_CHECKOUT, ".github/workflows/ci.yml"), "utf8");
  assert.deepEqual([...HOLD_RED_JOBS], ["deliberateRefusals", "gate"]);
  for (const job of HOLD_RED_JOBS) assert.match(ci, new RegExp(String.raw`\n {2}${job}:\n`), `${job} is a job in ci.yml`);
});
