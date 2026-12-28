/**
 * A CHANGE TO A FILE ESLINT READS FOR EVERY OTHER FILE LINTS THE WHOLE TREE (HEY-137). `eslint-suppressions.json` was not among them, so a push that changed only it linted nothing locally.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { selectLintScope } from "../../../scripts/rstest/select-tests.ts";

test("a change to eslint-suppressions.json alone falls back to the whole tree", () => {
  const scope = selectLintScope(["eslint-suppressions.json"], new Set(["eslint-suppressions.json"]));
  assert.equal(scope.kind, "fallback");
});
