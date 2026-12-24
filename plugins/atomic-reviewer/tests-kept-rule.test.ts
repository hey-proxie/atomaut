// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure text
import { test } from "node:test";
import assert from "node:assert/strict";
import { rereviewWords, reviewWords } from "./prompt.ts";
import { TESTS_KEPT_RULE } from "./tests-kept-rule.ts";

const GATE = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head.";

test("HEY-356: a first review, with and without a brief, and a re-review all carry the tests-kept rule", () => {
  const again = rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "https://github.com/o/r/pull/7", roleFile: "r.md", replies: [], doneWhen: null });
  for (const words of [reviewWords(GATE, { doneWhen: "## Done-when" }), reviewWords(GATE, undefined), again]) assert.ok(words.includes(TESTS_KEPT_RULE));
});

test("HEY-356: the rule names the check and its command, and a green check does not excuse a claim it contradicts", () => {
  assert.match(TESTS_KEPT_RULE, /output of its `test-titles` check/);
  assert.match(TESTS_KEPT_RULE, /node src\/test-titles\/test-titles-cli\.ts --base <base> --head <head>/);
  assert.match(TESTS_KEPT_RULE, /A claim the output contradicts is a finding, even when a `Tests-removed:` line makes the check green\./);
});
