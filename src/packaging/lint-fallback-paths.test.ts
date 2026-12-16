// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- calls `selectLintScope` on lists of paths; nothing reaches `gh`, `herdr`, `git` or the network
/**
 * A CHANGE TO A FILE ESLINT READS FOR EVERY OTHER FILE LINTS THE WHOLE TREE (HEY-137). `eslint-suppressions.json` was not among them, so a push that changed only it linted nothing locally.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectLintScope } from "../../scripts/rstest/select-tests.ts";

test("a change to eslint-suppressions.json alone falls back to the whole tree", () => {
  const scope = selectLintScope(["eslint-suppressions.json"], new Set(["eslint-suppressions.json"]));
  assert.equal(scope.kind, "fallback");
});
