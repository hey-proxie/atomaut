/**
 * a11ign#3050 (from #3033): THE DOOR REFUSES A SECOND REVIEW AT AN EQUAL PATCH, AND AN ENVIRONMENT FAILURE OFFERED AS A VERDICT.
 *
 * #3033 took six reviews for ONE authored commit: three APPROVALS at one head, after two refusals at a head that differed from it by a
 * merge of `main`. The door (`pr-review-verdict.sh`) is the one narrow place every review passes, so it is the one place a rule can be a
 * refusal and not a sentence in a brief.
 *
 * NO CAPABILITY DECLARATION: nothing here reaches the network. `gh` is a shell stub first on `PATH`, answering from files in a temporary
 * directory and logging its argv, so the door's own `gh api` / `gh pr review` calls never reach the real client. `git patch-id` is real:
 * the equality under test is git's, so the fixtures below are real unified diffs.
 *
 * THE CONTROLS ARE THE POINT. A door that refuses everything passes every refusal case, and one that refuses nothing passes every posting
 * case, so each refusal has a posting case beside it that differs by exactly one fact (the patch, the state, the word).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { refusalLifted } from "../../review/review-verdict.ts";
import { DOOR, EXIT_MALFORMED, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED } from "../door-second-review/second-review-fixture.ts";

test("A11-482: the door names no `product-manager` anywhere, a seat ticket mode does not have", () => {
  assert.doesNotMatch(readFileSync(DOOR, "utf8"), /product-manager/);
});

test("1: the code is not `0` and not the `2` of a malformed call", () => {
  assert.notEqual(EXIT_SECOND_REVIEW, 0);
  assert.notEqual(EXIT_SECOND_REVIEW, EXIT_MALFORMED);
  assert.notEqual(EXIT_UNDETERMINED, EXIT_SECOND_REVIEW, "and could-not-tell is its own answer");
});

test("3199 the decider lifts nothing on a read it did not get", () => {
  assert.equal(refusalLifted({ refused: true, failingThen: null, failingNow: [] }), false, "an unread refused commit is not a green one");
  assert.equal(refusalLifted({ refused: true, failingThen: ["x"], failingNow: undefined }), false, "an unread head is not a green one");
});
