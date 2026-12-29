import assert from "node:assert/strict";
import { test } from "node:test";

import { rereviewWords, reviewWords } from "./prompt.ts";
import { WHOLE_CHECK_RULE } from "./whole-check-rule.ts";

const GATE = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head.";

test("HEY-559: a first review, with and without a brief, and a re-review all carry the whole-check rule", () => {
  const again = rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "https://github.com/o/r/pull/7", roleFile: "r.md", replies: [], doneWhen: null });
  for (const words of [reviewWords(GATE, { doneWhen: "## Done-when" }), reviewWords(GATE, undefined), again]) assert.ok(words.includes(WHOLE_CHECK_RULE));
});

test("HEY-559: the rule asks for the acceptance command, the changed files' tests and a mutation, and not the whole check", () => {
  assert.match(WHOLE_CHECK_RULE, /run the acceptance command, the tests of the changed files by name, and a mutation of the changed lines\. Do not run the project's whole check \(`check:changed`/);
});

test("HEY-559: a whole-check acceptance line counts as met on a head whose checks wait only for the review", () => {
  assert.match(WHOLE_CHECK_RULE, /counts as met when the pull request's checks are green at the head, one that waits only for your review or for a hold on merging aside/);
});

test("HEY-577: the rule says a run passed only with exit code 0 and a VERDICT pass line, and that no verdict or an ended run is red", () => {
  assert.match(WHOLE_CHECK_RULE, /A test run under the toolchain's rstest config passed only with exit code 0 and a `VERDICT pass` line: a run with no verdict, or one that was ended by a signal, is red/);
});
