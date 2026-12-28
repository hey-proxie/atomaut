/** follow_pr: the sentence an item quotes of a review */
import assert from "node:assert/strict";

import { testEach } from "../../lib/test-each.ts";
import { firstSentence } from "./problem.ts";

testEach("the first sentence is the first that says something", [
  { name: "past the reviewer's opening line", body: "**Review of #1 at `ab`, by reviewer-1: not convinced**\n\nThe list in src/a.ts is unsorted. More.", said: "The list in src/a.ts is unsorted." },
  { name: "past a re-read's opening line and a heading", body: "Re-read of `ab` -- **not convinced**.\n## Findings\n- Rename it!", said: "Rename it!" },
  { name: "a line with no end", body: "please rebase", said: "please rebase" },
  { name: "nothing but a title", body: "# Findings\n", said: "" },
  { name: "a long one is cut", body: "a".repeat(300), said: `${"a".repeat(239)}…` },
], ({ body, said }) => assert.equal(firstSentence(body), said));
