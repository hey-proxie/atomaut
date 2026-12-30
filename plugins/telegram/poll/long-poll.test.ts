import assert from "node:assert/strict";
import { test } from "node:test";

import { nextCursor } from "./long-poll.ts";

test("the cursor is the last id plus one, never lower than the one before, and ignores an id that is not an integer", () => {
  assert.equal(nextCursor([{ update_id: 5 }, { update_id: 7 }, { update_id: 6 }], undefined), 8);
  assert.equal(nextCursor([{ update_id: 3 }], 20), 20);
  assert.equal(nextCursor([], 4), 4);
  assert.equal(nextCursor([{ update_id: "9" }, {}, null], undefined), undefined);
});
