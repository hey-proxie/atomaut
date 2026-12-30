/** Tests of `mismatch-verdict.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LONE, openPr,sibling, THREE_DEAD } from "../packaging/closes-declaration/closes-mismatch-check.test.support.ts";
import { isRepositoryWideResolutionFault, recentClosesSiblings } from "./mismatch-verdict.ts";

test("#2810 decider: declares, resolves none, and all 3 siblings resolve none -> repo-wide", () => {
  assert.equal(isRepositoryWideResolutionFault(LONE, THREE_DEAD), true);
});

test("#2810 decider POSITIVE CONTROLS: every other input is a lone mismatch", () => {
  const cases: [string, Parameters<typeof isRepositoryWideResolutionFault>][] = [
    ["one sibling resolves a number", [LONE, [sibling(1), sibling(2, [77]), sibling(3)]]],
    ["fewer than 3 siblings declare a Closes", [LONE, [sibling(1), sibling(2)]]],
    ["no siblings at all", [LONE, []]],
    ["the sibling lookup could not ask (null)", [LONE, null]],
    ["the PR under test has an accidental closure", [{ declared: [2810], resolved: [55] }, THREE_DEAD]],
    ["the PR under test resolved its own declaration", [{ declared: [2810], resolved: [2810] }, THREE_DEAD]],
    ["the PR under test declares no number", [{ declared: [], resolved: [] }, THREE_DEAD]],
  ];
  for (const [name, arguments_] of cases) assert.equal(isRepositoryWideResolutionFault(...arguments_), false, name);
});

test("#2810 siblings: the 3 newest OTHER open PRs declaring a non-empty Closes, drafts included", () => {
  const prs = [
    openPr(10, "Closes #1"), openPr(9, "Closes: none — docs only"), openPr(8, "no declaration"),
    openPr(7, "Closes #2, #3", [2]), openPr(6, "Closes #4"), openPr(5, "Closes #5"),
  ];
  assert.deepEqual(recentClosesSiblings(prs, 10), [sibling(7, [2]), sibling(6), sibling(5)]);
  assert.equal(recentClosesSiblings(null, 10), null, "could not ask stays null, never []");
});
