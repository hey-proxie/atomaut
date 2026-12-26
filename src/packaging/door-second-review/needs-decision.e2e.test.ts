
/**
 * HEY-82: `needs-decision` posts a comment review, and a standing block at an equal patch still refuses it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { NEEDS_JQ, EXIT_MALFORMED, EXIT_SECOND_REVIEW, FIRST, reviewAt, posted, runDoor } from "./second-review-fixture.ts";

const ASKS = `**Review of #7 at \`${FIRST.slice(0, 8)}\`, by reviewer-7: needs a decision (CI run 41)**`;

test("HEY-82: `needs-decision` posts a COMMENT review, neither approving nor blocking", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, verdict: "needs-decision", opener: ASKS });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
  assert.match(posted(calls)[0], / --comment /);
  assert.doesNotMatch(posted(calls)[0], /--approve|--request-changes/);
});

test("HEY-82: `needs-decision` over a standing block at an equal patch is refused, and its file is kept for the board", { skip: NEEDS_JQ }, () => {
  const { status, calls, kept, stderr } = runDoor({ head: FIRST, verdict: "needs-decision", opener: ASKS, reviews: [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-03T10:02:16Z" })] });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
  assert.ok(kept !== null, "the refused verdict is kept beside the door");
  assert.match(kept, /needs a decision/);
});

test("HEY-82: a verdict the door does not know is still a malformed call", () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, verdict: "undecided" as "needs-decision" });
  assert.equal(status, EXIT_MALFORMED, stderr);
  assert.match(stderr, /convinced, not-convinced or needs-decision/);
  assert.deepEqual(posted(calls), []);
});
