import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { CLEAR_SETTLE_MS } from "../../wake/fyi-queue.ts";
import { SETTLE_TEST_CLOCK_ENV, settleWaitMs } from "../../wake/fyi-delivery-and-limits.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

const HOST_DIR = fileURLToPath(new URL("../../../host/", import.meta.url));

const hasTestClock = (text: string) => text.includes(SETTLE_TEST_CLOCK_ENV);

test("#3769 (1): the settle waits what it always did unless a test clock is set -- and the clock can only SHORTEN it", () => {
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, {}), CLEAR_SETTLE_MS, "no variable: the real five seconds");
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "0" }), 0);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "250" }), 250);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "60000" }), CLEAR_SETTLE_MS, "a stray large value never slows the tick");
  for (const typo of ["", "fast", "-1", "1.5", "5s", " 0"]) {
    assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: typo }), CLEAR_SETTLE_MS, `"${typo}" is ignored, so a typo waits the real time`);
  }
});

test("#3769 (3): nothing under the host's unit files sets the test clock (the positive control is the scan itself)", () => {
  const files = readdirSync(HOST_DIR, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  assert.ok(files.includes("worktree-prune.service.in"), `the scan must reach the shipped units; it read ${files.join(", ")}`);
  assert.ok(hasTestClock(`Environment=${SETTLE_TEST_CLOCK_ENV}=0`), "the marker recognises a unit that DID set it");
  const offenders = files.filter((name) => hasTestClock(readFileSync(join(HOST_DIR, name), "utf8")));
  assert.deepEqual(offenders, [], "a unit that sets the test clock would make the production tick settle in no time");
});
