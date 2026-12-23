// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: text in, a boolean out
import { test } from "node:test";
import assert from "node:assert/strict";
import { isNotice } from "./board-notices.ts";

test("HEY-327: the board's record, a Not armed comment and a comment labelled non-blocking are notices", () => {
  for (const text of [
    "**work-gate, pr-review-blocked:** the review holding this pull request (`CHANGES_REQUESTED`) was posted at `1a2b3c4d`",
    "<!-- arm-refused: open-blocker 12 -->\n**Not armed: #12 is open.** It arms once that closes.",
    "**Mutation (non-blocking): 7 survivors.**",
    "<!-- mutation-report -->\n\n**Mutation (non-blocking): 7 survivors.**",
    "  nit (non-blocking): rename this",
    "**nit (non-blocking)**: rename this",
  ]) assert.equal(isNotice(text), true, text);
});

test("HEY-327: a comment that only mentions the words further on is not a notice", () => {
  for (const text of [
    "One blocker, and a (non-blocking) nit",
    "This is not non-blocking",
    "Please fix the leak. The other one is (non-blocking): see below.",
    "Rename this.\nnit (non-blocking): and this",
    "> **Mutation (non-blocking): 7 survivors.**\n\nPlease fix survivors 3 and 4 before merge.",
    "dependabot-auto:red -- the checks failed",
    "",
  ]) assert.equal(isNotice(text), false, text);
});
