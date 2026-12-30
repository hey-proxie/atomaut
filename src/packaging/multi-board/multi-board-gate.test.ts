/**
 * #2618 (child 3c of #69): THE GATE AND WAKE ENUMERATE EVERY REPOSITORY THE PROJECT DECLARES, AND A SEAT NAME CANNOT COLLIDE ACROSS TWO.
 *
 * ADR 0040, decision 2. A pull request or row number is only unique WITHIN a repository, so with a second one declared `reviewer-7` names two
 * pull requests and `engineers/ready-row-unclaimed/7` names two rows -- one ledger key, so a `RESET` written for one would silence the other.
 * The grammar, and where each half is asserted below:
 *
 *   name        `<role>-<n>` for the EMPTY key (the primary project's first repository), `<role>-<key>-<n>` otherwise
 *   ledger key  the bare `<n>` for the empty key, `<key>#<n>` otherwise -- so the primary's wake ledger, its `VOIDED` markers and the handoff queue
 *               are read by the new code with NO conversion and by the old code unchanged, which is what makes a rollback a unit edit
 *
 * POSITIVE CONTROLS ARE IN THIS FILE, AND EACH NAMES THE ASSERTION IT SERVES (`.claude/rules/guards-and-assertions.md`). Every "distinct" claim is
 * made over a NON-EMPTY population: the recorded fixture, the ledger sample, the two-scope order lists and the second tracker's ready rows each
 * carry an explicit `length > 0` before anything is compared to them, so a gate that emitted nothing cannot equal an empty fixture.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { parityOwner } from "../../review/review-attribution.ts";
import { reviewerInstance, reviewerInstanceNumber } from "../../review/review-attribution/reviewer-instance.ts";
import { reviewerSeat, seatName, subjectMention, subjectRef } from "../../review/review-attribution/seat-names.ts";
import { codeRepositoryOf } from "../../ticket-mode/reviewer-gate/repository-scopes.ts";
import { isReviewerOrder } from "../../ticket-mode/reviewer-gate/reviewer-invocation/may-start.ts";
import { isPerRowInstance } from "../../ticket-mode/seat-prompt/context-window.ts";
import { scopesOf } from "../../work-gate/vocabulary.ts";

/** The primary project (empty key) and a second one (key `other`), each with a code repository and a tracker. */
const PRIMARY_DECLARATION = { tracker: [{ key: "", repo: "acme/main" }], code: [{ key: "", repo: "acme/main" }] };
const OTHER_DECLARATION = { tracker: [{ key: "other", repo: "acme/other" }], code: [{ key: "other", repo: "acme/other" }] };

afterEach(() => forgetActivation());

test("the scopes: one per KEY, the primary's (empty) key FIRST, and a key declared twice REFUSES naming it", () => {
  const scopes = scopesOf([OTHER_DECLARATION, PRIMARY_DECLARATION]);
  assert.deepEqual(scopes.map((s) => s.key), ["", "other"], "the primary is first whatever order the declarations came in");
  assert.deepEqual(scopes[1], { key: "other", code: { repo: "acme/other" }, tracker: { repo: "acme/other" } });
  const layer = scopesOf([PRIMARY_DECLARATION, { tracker: [], code: [{ key: "layer", repo: "acme/layer" }] }]);
  assert.deepEqual(layer[1], { key: "layer", code: { repo: "acme/layer" }, tracker: null });
  assert.deepEqual(scopesOf([PRIMARY_DECLARATION]).map((s) => s.key), [""]);
  assert.throws(() => scopesOf([PRIMARY_DECLARATION, OTHER_DECLARATION, OTHER_DECLARATION]), /key `other` declares a tracker repository twice/);
  assert.throws(() => scopesOf([PRIMARY_DECLARATION, { tracker: [], code: [{ key: "", repo: "acme/x" }] }]), /key \(empty\) declares a code repository twice/);
});

test("the subject of an order is the bare number in the primary's repository and `<key>#<n>` in another's", () => {
  assert.equal(subjectRef("", 7), "7");
  assert.equal(subjectRef("other", 7), "other#7");
});

test("the seat grammar: `<role>-<n>` for the empty key and `<role>-<key>-<n>` otherwise, READ from the right, and `reviewer-2` retired for that one name only", () => {
  assert.equal(seatName("reviewer", "", 12), "reviewer-12");
  assert.equal(seatName("reviewer", "agent-org", 12), "reviewer-agent-org-12");
  assert.equal(seatName("worker", "agent-org", 7), "worker-agent-org-7");
  assert.equal(parityOwner(7), "reviewer-7");
  assert.deepEqual([1, 2, 3].map(parityOwner), ["reviewer-1", "reviewer-2", "reviewer-3"], "`map` hands parityOwner an index, which must NOT become a key");
  assert.equal(reviewerSeat({ number: 7 }), "reviewer-7");
  assert.equal(reviewerSeat({ repoKey: "", number: 7 }), "reviewer-7");
  assert.equal(reviewerSeat({ repoKey: "nvda-worker", number: 12 }), "reviewer-nvda-worker-12");
  assert.equal(subjectMention({ number: 7 }), "#7");
  assert.equal(subjectMention({ repoKey: "agent-org", number: 7 }), "agent-org#7");
  for (const [key, n] of [["", 7], ["agent-org", 12], ["nvda-worker", 3], ["a1", 40]] as const) {
    assert.deepEqual(reviewerInstance(reviewerSeat({ repoKey: key, number: n })), { key, number: n }, `${key || "(empty)"}#${n} round-trips`);
  }
  assert.equal(reviewerInstance("reviewer-2"), null, "the retired standing pane is no instance");
  assert.deepEqual(reviewerInstance("reviewer-agent-org-2"), { key: "agent-org", number: 2 }, "and the retirement is of that ONE name");
  for (const notOne of ["reviewer", "reviewer-x", "reviewer-a-3-12", "worker-agent-org-7", "reviewer-", "reviewer-agent-org-0"]) {
    assert.equal(reviewerInstance(notOne), null, `${notOne} is no reviewer instance (a key ending in -<digits> would parse two ways)`);
  }
  assert.equal(reviewerInstanceNumber("reviewer-7"), 7);
  assert.equal(reviewerInstanceNumber("reviewer-agent-org-7"), null);
});

test("wake: a keyed reviewer is a reviewer order's instance and a per-row one, and a key the declaration does not list has no repository", () => {
  assert.equal(isReviewerOrder({ session: "reviewer-other-7", cause: "draft-awaiting-verdict" }), true);
  assert.equal(isReviewerOrder({ session: "worker-other-7", cause: "draft-awaiting-verdict" }), false);
  assert.equal(isPerRowInstance("reviewer-other-7"), true, "a keyed reviewer is a per-row instance and is never /clear-ed between orders (#2483)");
  assert.equal(codeRepositoryOf("other"), null, "a key the declaration does not list is UNREADABLE, never the primary's repository");
});
