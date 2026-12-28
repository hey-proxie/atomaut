import assert from "node:assert/strict";
import { test } from "node:test";

import { filingRoom, reserveOf } from "./filing-room.ts";
import { NO_UPKEEP } from "./state.ts";

const counted = (active: number, limit: number | null) => ({ ...NO_UPKEEP, active, limit });

test("HEY-293: agents may file up to the limit less 4% of it: 240 of 250, 96 of 100", () => {
  assert.deepEqual([reserveOf(250), reserveOf(100), reserveOf(10)], [10, 4, 1]);
  assert.deepEqual([234, 239, 240, 250].map((active) => filingRoom(counted(active, 250))), [6, 1, 0, 0]);
  assert.equal(filingRoom(counted(90, 100)), 6);
});

test("HEY-293: there is no room while a refusal stands, and no limit for a tracker with none or one never counted", () => {
  const refused = { at: 1, message: "usage limit exceeded" };
  assert.equal(filingRoom({ ...counted(10, 250), refused }), 0);
  assert.equal(filingRoom(counted(9000, null)), null);
  assert.equal(filingRoom(NO_UPKEEP), null);
});
