/** HEY-543: which states of a pull request are settled. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isSettledPull } from "./settled-pull.ts";

test("HEY-543: a merged or closed pull request is settled, an open or unread one is not", () => {
  assert.deepEqual(["MERGED", "CLOSED", "OPEN", null, undefined].map(isSettledPull), [true, true, false, false, false]);
});
