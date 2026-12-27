
/**
 * a11ign#3087: a code owner's scoped approval is not a verdict, so it does not refuse the door; a verdict-opening review beside it still does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { NEEDS_JQ, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED, FIRST, AFTER_MERGE_OF_MAIN, SCOPED_APPROVAL, reviewAt, posted, runDoor } from "./second-review-fixture.ts";
import type { Review } from "./index.types.ts";

test("3087: a code owner's scoped APPROVED at the head, which does not open as a verdict, lets the door post", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T21:57:19Z", body: SCOPED_APPROVAL })],
  });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1, "the reviewer's verdict was posted once");
  assert.match(posted(calls)[0], /--approve/);
});

function assertPostsWithoutVerdict(state: Review["state"], body: Review["body"]): void {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [{ ...reviewAt({ commit: AFTER_MERGE_OF_MAIN, state, when: "2026-10-02T21:57:19Z" }), body }] });
  assert.equal(status, 0, `${state} ${JSON.stringify(body)}: ${stderr}`);
  assert.equal(posted(calls).length, 1, state);
}

test("3087: the same with CHANGES_REQUESTED, and with an empty or absent body", { skip: NEEDS_JQ }, () => {
  for (const [state, body] of [["CHANGES_REQUESTED", SCOPED_APPROVAL], ["APPROVED", ""], ["APPROVED", null]] as const) assertPostsWithoutVerdict(state, body);
});

test("3087 CONTROL: a scoped approval beside a verdict-opening one at the head still refuses, and names the verdict", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [
      reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T18:00:00Z" }),
      reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T21:57:19Z", body: SCOPED_APPROVAL }),
    ],
  });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.match(stderr, /APPROVED at 2026-10-02T18:00:00Z/, "the verdict stands, not the newer scoped approval");
  assert.deepEqual(posted(calls), []);
});

test("3087 CONTROL: an opener naming ANOTHER pull request is not this one's verdict", { skip: NEEDS_JQ }, () => {
  const other = "**Review of #8 at `c7764afb`, by reviewer-8: convinced (CI run 41)**";
  const { status } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T18:00:00Z", body: other })] });
  assert.equal(status, 0);
});

test("3087 CONTROL: a verdict-opening review at a DIFFERENT commit with an equal patch still refuses, though a scoped approval stands at the head", { skip: NEEDS_JQ }, () => {
  const { status, calls } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [
      reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" }),
      reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T21:57:19Z", body: SCOPED_APPROVAL }),
    ],
  });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
});

test("3087 CONTROL: a failing read is still exit 4 when the only review is a scoped approval", { skip: NEEDS_JQ }, () => {
  const { status } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-02T21:57:19Z", body: SCOPED_APPROVAL })], failing: "reviews" });
  assert.equal(status, EXIT_UNDETERMINED);
});
