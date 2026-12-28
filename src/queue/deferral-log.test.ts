/**
 * Fixtures live in a scratch directory only: nothing here reaches the fleet, GitHub or a real ledger.
 * `finishTick` is the gate's one caller, and it hands the ledger over. The quiet-tick test asks no herdr, since the quiet exit comes before the roster is read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { KEY, T0 } from "./deferral-log.test.support.ts";
import { parseDeferralLog } from "./deferral-log.ts";

test("a line that does not parse THROWS, naming the file, as readDeferralHistory does", () => {
  assert.deepEqual(parseDeferralLog(`${KEY}\t${T0}\t${T0 + 1}\tdelivered\n\n`), [{ key: KEY, startMs: T0, endMs: T0 + 1, how: "delivered" }]);
  for (const bad of [`${KEY}\t${T0}`, `${KEY}\t${T0}\t${T0 + 1}`, `${KEY}\t${T0}\t${T0 + 1}\tmaybe`, `${KEY}\tx\t${T0}\tgone`, `${KEY}\t${T0}\t${T0 - 1}\tgone`, `${KEY}\t${T0}\t${T0 + 1}\tgone\textra`, `\t${T0}\t${T0 + 1}\tgone`]) {
    assert.throws(() => parseDeferralLog(bad, "/x/wake-deferral-log"), /\/x\/wake-deferral-log has a line that is not/, bad);
  }
});
