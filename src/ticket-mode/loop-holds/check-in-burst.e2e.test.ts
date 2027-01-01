/**
 * The check-in burst (HEY-660) with no inspector, against a throwaway board: nothing is opened, and the samples say the board thread was held.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import { timedRead } from "../../../scripts/loop-load-program/reads.ts";
import type { BurstRun, Form } from "./check-in-burst.e2e.types.ts";
import { assertBurstOf, assertRead, burst } from "./check-in-burst.test.support.ts";

const UNINSPECTED: Form = { options: ["--no-inspector", "--settle=4"], ends: String.raw`1 bursts, \d+ calls failed, inspector never opened` };

test("a burst with no inspector opens none and says from the samples that the board thread was held", { skip: process.platform !== "linux" }, async () => {
  await assertBurstOf(assertUninspected);
});

/** The `run` with no inspector, and what it must show. */
async function assertUninspected(run: BurstRun): Promise<void> {
  const folder = await burst(run, UNINSPECTED);
  assert.deepEqual(readdirSync(folder).filter((name) => name.startsWith("profile")), []);
  assertRead(folder, /^The board thread was held during a late call \(burst 1\) and the kept profile does not name what by\./);
  const inspector = await timedRead(run.inspectPort, "/json/list");
  assert.equal(inspector.status, 0);
}
