/**
 * The replay takes its judgment causes from `cause-declaration.ts`, never a copy, or it would pass whatever that declaration said.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";

test("#3652: answer-owed is no longer declared a judgment cause", () => {
  assert.equal(JUDGMENT_CAUSES.includes("answer-owed"), false);
});
