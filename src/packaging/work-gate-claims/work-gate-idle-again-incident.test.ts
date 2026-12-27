import assert from "node:assert/strict";
import { test } from "node:test";
import { STALL_INTERVAL_MS } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { IDLE_CLAIMANT_MINUTES, STOPPED_CLAIMANT_MINUTES } from "../../claims/idle-claimant.ts";

const MIN = 60_000;
const stoppedMinutes = STOPPED_CLAIMANT_MINUTES;
const idleMinutes = IDLE_CLAIMANT_MINUTES;
test("the figures: the idle bound for a holder with a pull request is 30 minutes, the stopped holder's stays 10, and the release interval stays 120 (a11ign#4957 cause 3)", () => {
  assert.equal(idleMinutes, 30);
  assert.equal(stoppedMinutes, 10);
  assert.equal(STALL_INTERVAL_MS, 120 * MIN);
});
