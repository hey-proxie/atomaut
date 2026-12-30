import assert from "node:assert/strict";
import { test } from "node:test";

import { verdictOf } from "./reply-verdict.ts";

test("verdictOf: the last line decides, and `not convinced` is never read as `convinced` (the substring trap)", () => {
  assert.equal(verdictOf("## Spec\n...\nVERDICT: not convinced\n"), "not convinced");
  assert.equal(verdictOf("## Spec\n...\nVERDICT: convinced\n"), "convinced");
  assert.equal(verdictOf("**VERDICT: Not Convinced**"), "not convinced");
  assert.equal(verdictOf("body\n\nVERDICT: convinced   \n\n"), "convinced", "trailing blank lines do not hide the last line");
});

test("verdictOf: a verdict that is not the last line, or no verdict, is null and never a guess", () => {
  assert.equal(verdictOf("VERDICT: convinced\nbut then more text"), null);
  assert.equal(verdictOf("I am convinced."), null);
  assert.equal(verdictOf(""), null);
});

test("verdictOf: the role file's own first line is the fallback, and a last line that disagrees with it is null", () => {
  assert.equal(verdictOf("**Review of #9 at `abcd1234`, by reviewer: not convinced — a Done-when item is missing.**\n\n## Spec"), "not convinced");
  assert.equal(verdictOf("**Review of #9 at `abcd1234`, by reviewer: convinced.**\n\n## Spec\nVERDICT: convinced"), "convinced");
  assert.equal(verdictOf("**Review of #9 at `abcd1234`, by reviewer: convinced.**\n\n## Spec\nVERDICT: not convinced"), null);
});
