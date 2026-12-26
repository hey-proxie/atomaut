// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it calls pure functions
import { test } from "node:test";
import assert from "node:assert/strict";
import { levelLine } from "./level-line.ts";

test("HEY-364: a stated level ends the line, and line breaks are joined so that it stays with what it says", () => {
  assert.equal(levelLine("the rerun did not pass:\n  one job", "error"), "the rerun did not pass: one job level=error");
  assert.equal(levelLine("0 refused", "info"), "0 refused level=info");
});
