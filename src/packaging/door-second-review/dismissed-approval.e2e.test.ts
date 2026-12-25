
/**
 * a11ign#4029: a door-posted approval is lifted by a dismissal of the same account's hand duplicate, and the lift lifts only itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { NEEDS_JQ, EXIT_SECOND_REVIEW, FIRST, AFTER_MERGE_OF_MAIN, reviewAt, posted, runDoor } from "./second-review-fixture.ts";

const DOOR_APPROVAL_AT_358 = reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-07T19:47:46Z" });
/**
 * The by-hand duplicate, after dismissal: not a verdict by its opener, and its state is the account's latest.
 * GitHub reads `reviewDecision` from each account's latest review, so this dismissal, not the approval beneath it, decides what a merge sees.
 */
const HAND_DUPLICATE_DISMISSED = reviewAt({ commit: FIRST, state: "DISMISSED", when: "2026-10-07T19:47:52Z", body: "" });

test("4029 (1) the #358 shape: a door-posted APPROVED at H, then a DISMISSED review by the same account at H, posts exactly ONE approval", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [DOOR_APPROVAL_AT_358, HAND_DUPLICATE_DISMISSED] });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
  assert.match(posted(calls)[0], /--approve/);
  assert.deepEqual(calls.filter((c) => /dismissals/.test(c)), [], "no human dismissal is in the path: the door never calls a `dismissals` endpoint");
});

test("4029 (2) CONTROL: the same APPROVED at H with NO later dismissal is still refused (exit 3)", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [DOOR_APPROVAL_AT_358] });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
});

test("4029 (3) CONTROL: a DISMISSED review by ANOTHER account does not lift the refusal", { skip: NEEDS_JQ }, () => {
  const { status, calls } = runDoor({ head: FIRST, reviews: [DOOR_APPROVAL_AT_358, { ...HAND_DUPLICATE_DISMISSED, user: "someone-else" }] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
});

test("4029 (4) CONTROL: a DISMISSED review BEFORE the approval does not lift it (the approval is the account's latest)", { skip: NEEDS_JQ }, () => {
  const dismissedFirst = { ...HAND_DUPLICATE_DISMISSED, when: "2026-10-07T19:40:00Z" };
  const { status, calls } = runDoor({ head: FIRST, reviews: [dismissedFirst, DOOR_APPROVAL_AT_358] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
});

test("4029 (5) the lifted approval lifts only itself: an older APPROVED, a dismissal, then a NEWER door APPROVED is refused again", { skip: NEEDS_JQ }, () => {
  const reposted = reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-07T20:30:00Z" });
  const { status, calls } = runDoor({ head: FIRST, reviews: [DOOR_APPROVAL_AT_358, HAND_DUPLICATE_DISMISSED, reposted] });
  assert.equal(status, EXIT_SECOND_REVIEW, "once the one fresh approval is posted the door is back to refusing a second");
  assert.deepEqual(posted(calls), []);
});

test("4029 (6) the same lift at an equal patch ON ANOTHER COMMIT (a merge of main between the approval and the dismissal)", { skip: NEEDS_JQ }, () => {
  const dismissedLater = reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "DISMISSED", when: "2026-10-07T19:47:52Z", body: "" });
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [DOOR_APPROVAL_AT_358, dismissedLater] });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
});
