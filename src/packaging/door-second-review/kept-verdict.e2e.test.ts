
/**
 * A11-290: a re-review refused for an equal patch keeps a copy of its verdict file beside it; the refusals that post nothing keep none.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { NEEDS_JQ, EXIT_SECOND_REVIEW, FIRST, AFTER_MERGE_OF_MAIN, openerAt, reviewAt, posted, runDoor } from "./second-review-fixture.ts";

test("A11-290: a re-review refused for an equal patch leaves a copy of its verdict file beside it, word for word, and says so", { skip: NEEDS_JQ }, () => {
  const { status, kept, stderr, calls } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "CHANGES_REQUESTED", when: "2026-10-02T18:12:56Z" })], verdict: "not-convinced", body: "The 200 KB limit is still exceeded: dist/app.js is 340 KB." });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), [], "the refusal still posts nothing");
  assert.equal(kept, `${openerAt(AFTER_MERGE_OF_MAIN)}\n\nThe 200 KB limit is still exceeded: dist/app.js is 340 KB.\n`);
  assert.match(stderr, /the refused verdict is kept at .*\/refused-verdict\.md; the board records its reasons on #7 and in the run's log/);
});

test("A11-290: CONTROL: a review that posts, and a refusal of another kind, leave no copy", { skip: NEEDS_JQ }, () => {
  assert.equal(runDoor({ head: AFTER_MERGE_OF_MAIN }).kept, null, "a first review posts and keeps nothing");
  assert.equal(runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" })], failing: "compare" }).kept, null, "could-not-tell (exit 4) keeps nothing: the door is run again");
  assert.equal(runDoor({ head: AFTER_MERGE_OF_MAIN, opener: "not a verdict line" }).kept, null, "a malformed call (exit 2) keeps nothing");
});
