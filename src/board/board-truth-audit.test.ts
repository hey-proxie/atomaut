/** The tick's own repository is the only one read for open rows, since a second declared tracker is read beside it, with its own open-list read. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { closesOf } from "../board-truth-audit/row-readings.ts";
import { declaredRowsFromBody } from "../close-rows-for-merged-pr/close-rows-for-merged-pr.ts";
import { forgetActivation } from "../plugins/active.ts";

afterEach(() => forgetActivation());

test("(2) the copied `Closes` parser reads every body as `declaredRowsFromBody` does", () => {
  const bodies = ["Closes #10", "Closes: #10, #11", "closes #10 and #11", "Closes: none -- a docs change", "Closes other/repo#10", "Closes #10, other/repo#11", "Acceptance: x\nCloses #4\nCloses #5", "", "prose Closes #10 mid-line", undefined];
  for (const body of bodies) assert.deepEqual(closesOf(body ?? null), declaredRowsFromBody(body ?? null), JSON.stringify(body));
  assert.deepEqual(closesOf("Closes: #10, #11"), [10, 11], "the pin is not vacuous: it reads two rows");
});
