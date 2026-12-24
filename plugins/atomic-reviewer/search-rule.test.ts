// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure text
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEARCHES_LINE } from "../../src/ticket-mode/brief-text/brief-common.ts";
import { rereviewWords, reviewWords } from "./prompt.ts";
import { SEARCH_RULE } from "./search-rule.ts";

const GATE = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head.";

test("HEY-292: a first review, with and without a brief, and a re-review all carry the search rule", () => {
  const again = rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "https://github.com/o/r/pull/7", roleFile: "r.md", replies: [], doneWhen: null });
  for (const words of [reviewWords(GATE, { doneWhen: "## Done-when" }), reviewWords(GATE, undefined), again]) assert.ok(words.includes(SEARCH_RULE));
});

test("HEY-292: the reviewer's rule opens as the worker's does, and keeps it in its checkout, out of the clones, the reviews and the home folder", () => {
  const opening = "**Searches**: search inside your own";
  for (const rule of [SEARCH_RULE, SEARCHES_LINE]) {
    assert.ok(rule.startsWith(opening), rule);
    assert.match(rule, /never the folder that holds the clones, .*your home/);
  }
  assert.match(SEARCH_RULE, /^\*\*Searches\*\*: search inside your own checkout, never the folder that holds the clones, the folder that holds all reviews, or your home\./);
});
