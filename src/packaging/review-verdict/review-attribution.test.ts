/**
 * #2127 (owner rule changed by #2401: PR n belongs to `reviewer-<n>`, and the passages below that say odd/even
 * describe the rule as it stood when the defect was measured): THE REVIEWER PARITY RULE, MADE OBSERVABLE -- and the proof that this reader could not be
 * satisfied by the account that posts the review.
 *
 * THE DEFECT THIS PINS. `.claude/rules/agent-practices.md` gives odd pull requests to `reviewer` and
 * even ones to `reviewer-2`, and `work-gate.ts` routes on exactly that. On 2026-09-23 `reviewer-2`
 * reviewed #2105 -- an ODD number -- twice, including the APPROVED, and nothing could see it: all four
 * reviews on that pull request carry `user.login == "a11ign-bot"`, because the two sessions share one
 * GitHub account. The session's name lived only in the review's body prose. A rule nothing can observe
 * cannot be enforced, reported, or counted; a human reading four review bodies an hour later is what
 * found this one.
 *
 * THE POSITIVE CONTROL IS THE #2105 SHAPE ITSELF, and it is the test that must fail if this reader
 * stops working: an odd pull request with a `reviewer-2` attribution must read as a VIOLATION. The
 * `correct` cases below pass for a reader that answers "correct" to everything, so they are not the
 * control -- they are what stops the violation case being met by answering "violation" to everything.
 *
 * AND THE THIRD CASE IS THE WHOLE POINT: two reviews with the SAME `user.login` and different
 * reviewing sessions must come apart. A reader keyed on the login finds no disagreement anywhere in
 * this repository and looks like it works.
 *
 * FIELD NAMES ARE MEASURED, NOT GUESSED. The status fixtures below are the literal shapes GitHub
 * returned on 2026-09-23T12:40:51Z for a real status written by `a11ign-bot` (scopes `gist`,
 * `read:org`, `repo`; repository permission `push: true`) onto commit `74e4d1c5` of this row's own
 * branch: REST `commits/{sha}/statuses` spells `target_url`, GraphQL's `statusCheckRollup.contexts`
 * spells `targetUrl`, and a `StatusContext` node carries NO `name` -- which is why `newestPerName`
 * skips it and an attribution status cannot disturb the gate's read of the checks.
 */
/** This file spawns no `gh` and declares no capability: the only `gh` is the fake shim `fakeGh` writes first on `PATH`, and the module under test spawns nothing. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { attributedSession, ATTRIBUTION_CONTEXT_PREFIX, attributionContext, PARITY, parityOfReview, parityOwner, parityViolationsOnCommit, PER_PR_REVIEWERS_FROM, reviewingSession } from "../../review/review-attribution.ts";
import { RETIRED_REVIEWERS } from "../../review/review-attribution/reviewer-instance.ts";
import { DOOR } from "./review-attribution.test.support.ts";

/** A review on #2105, whose owner is `reviewer-2105` (#2401); `reviewer-2` posted it under the old odd/even rule. */
const REVIEW_2105_APPROVAL = {
  html_url: "https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-5290312345",
  commit_id: "e1b8b7bc0000000000000000000000000000abcd",
  state: "APPROVED",
  user: { login: "a11ign-bot" },
};

/** The review `reviewer` posted on the same commit, one minute later. Same account, other session. */
const REVIEW_2105_REFUSAL = {
  html_url: "https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-5290399999",
  commit_id: "e1b8b7bc0000000000000000000000000000abcd",
  state: "CHANGES_REQUESTED",
  user: { login: "a11ign-bot" },
};

/**
 * REST `commits/{sha}/statuses`: `target_url`, measured. It carries no time, so an unstamped record cannot show that it predates the rule.
 * @param session the reviewing session's name
 * @param targetUrl the review's html_url the status points at
 */
const restStatus = (session: string, targetUrl: string) =>
  ({ context: attributionContext(session), state: "success", target_url: targetUrl });

/**
 * GraphQL `statusCheckRollup.contexts.nodes`: `targetUrl`, no `name`, measured. Its stamp predates the per-PR rule, so read by today's rule it would accuse a reviewer of obeying the rule then in force.
 * @param session the reviewing session's name
 * @param targetUrl the review's html_url the status points at
 */
const rollupStatus = (session: string, targetUrl: string) =>
  ({ __typename: "StatusContext", context: attributionContext(session), state: "SUCCESS",
     targetUrl, createdAt: "2026-09-23T12:40:51Z" });

test("#2401: the owner of PR n is `reviewer-<n>` for every n, and the odd/even split is gone", () => {
  assert.deepEqual([1, 2, 3, 4].map(parityOwner), ["reviewer-1", "reviewer-2", "reviewer-3", "reviewer-4"]);
  assert.equal(parityOwner(2105), "reviewer-2105");
  assert.equal(parityOwner(2398), "reviewer-2398");
  assert.equal(parityOwner("2127"), "reviewer-2127", "a string number is the same pull request");
  assert.notEqual(parityOwner(2105), parityOwner(2106));
  assert.notEqual(parityOwner(2105), parityOwner(2107), "odd/odd must not collapse to `reviewer`");
});

test("#2127 (1): a review by the pull request's OWN instance reads as correct", () => {
  const statuses = [restStatus("reviewer-2105", REVIEW_2105_REFUSAL.html_url)];
  assert.equal(reviewingSession(REVIEW_2105_REFUSAL, statuses), "reviewer-2105");
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_REFUSAL, statuses }), PARITY.correct);
});

test("#2127 (2) POSITIVE CONTROL: another pull request's instance reviewing #2105 reads as a VIOLATION", () => {
  const statuses = [restStatus("reviewer-2126", REVIEW_2105_APPROVAL.html_url)];
  assert.equal(reviewingSession(REVIEW_2105_APPROVAL, statuses), "reviewer-2126");
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_APPROVAL, statuses }), PARITY.violation);
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2105, statuses }), ["reviewer-2126"]);
});

test("#2127 (3): two reviews with the SAME `user.login` and different sessions come apart -- which is "
  + "what a reader keyed on the account cannot do", () => {
  const statuses = [
    rollupStatus("reviewer-2126", REVIEW_2105_APPROVAL.html_url),
    rollupStatus("reviewer-2105", REVIEW_2105_REFUSAL.html_url),
  ];
  assert.equal(REVIEW_2105_APPROVAL.user.login, REVIEW_2105_REFUSAL.user.login,
    "the fixture only means something while both reviews carry the identical account");
  assert.equal(reviewingSession(REVIEW_2105_APPROVAL, statuses), "reviewer-2126");
  assert.equal(reviewingSession(REVIEW_2105_REFUSAL, statuses), "reviewer-2105");
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_APPROVAL, statuses }), PARITY.violation);
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_REFUSAL, statuses }), PARITY.correct);
});

test("#2401: a retired standing reviewer's status stamped BEFORE the cutover is history, not a violation", () => {
  const statuses = [rollupStatus("reviewer-2", REVIEW_2105_APPROVAL.html_url),
    rollupStatus("reviewer", REVIEW_2105_REFUSAL.html_url)];
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_APPROVAL, statuses }), PARITY.retired);
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_REFUSAL, statuses }), PARITY.retired);
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2105, statuses }), []);
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2398, statuses }), [],
    "and the same on an even pull request, where `reviewer-2` was never the owner of #2398");
});

test("#2401 CONTROL: the same retired names are VIOLATIONS once stamped after the cutover, or unstamped", () => {
  const after = { ...rollupStatus("reviewer-2", REVIEW_2105_APPROVAL.html_url),
    createdAt: new Date(Date.parse(PER_PR_REVIEWERS_FROM) + 1).toISOString() };
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_APPROVAL, statuses: [after] }),
    PARITY.violation);
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2105, statuses: [after] }), ["reviewer-2"]);
  const unstamped = restStatus("reviewer", REVIEW_2105_REFUSAL.html_url);
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2105, statuses: [unstamped] }), ["reviewer"]);
  assert.ok(RETIRED_REVIEWERS.includes("reviewer") && RETIRED_REVIEWERS.includes("reviewer-2"));
});

test("#2401: `reviewer-2` IS the owner of PR 2, so its status there is correct in both eras", () => {
  const review = { ...REVIEW_2105_APPROVAL, html_url: "https://github.com/a11ign/a11ign/pull/2#pullrequestreview-1" };
  const statuses = [restStatus("reviewer-2", review.html_url)];
  assert.equal(parityOfReview({ prNumber: 2, review, statuses }), PARITY.correct);
});

test("#2127: a commit with only the OWNER's attributions reports no violation -- the empty "
  + "answer whose positive control is the test above", () => {
  const statuses = [rollupStatus("reviewer-2105", REVIEW_2105_REFUSAL.html_url)];
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2105, statuses }), []);
});

test("#2127: today's state -- four reviews, one account, NO attribution statuses -- reads as "
  + "`unobservable`, never as correct", () => {
  for (const review of [REVIEW_2105_APPROVAL, REVIEW_2105_REFUSAL]) {
    assert.equal(reviewingSession(review, []), null);
    assert.equal(parityOfReview({ prNumber: 2105, review, statuses: [] }), PARITY.unobservable);
  }
  assert.deepEqual(parityViolationsOnCommit({ prNumber: 2105, statuses: [] }), []);
});

test("#2127: a status pointing at ANOTHER review on the same commit attributes nothing here", () => {
  const statuses = [restStatus("reviewer-2", REVIEW_2105_APPROVAL.html_url)];
  assert.equal(reviewingSession(REVIEW_2105_REFUSAL, statuses), null);
  assert.equal(parityOfReview({ prNumber: 2105, review: REVIEW_2105_REFUSAL, statuses }), PARITY.unobservable);
});

test("#2127: two sessions claiming ONE review is a contradiction, not a tie to break", () => {
  const statuses = [
    restStatus("reviewer", REVIEW_2105_APPROVAL.html_url),
    restStatus("reviewer-2", REVIEW_2105_APPROVAL.html_url),
  ];
  assert.equal(reviewingSession(REVIEW_2105_APPROVAL, statuses), null);
});

test("#2127: a status that is not an attribution is not read as one", () => {
  assert.equal(attributedSession({ context: "ts / run", state: "success" }), null);
  assert.equal(attributedSession({ context: ATTRIBUTION_CONTEXT_PREFIX, state: "success" }), null,
    "a bare `review/` names no session and must not read as one");
  assert.equal(attributedSession({ context: "reviewer", state: "success" }), null);
  assert.equal(attributedSession({ context: "review/worker-judge" }), "worker-judge",
    "an unrostered name is still a fact about who reviewed");
});

test("#2127: the door's context prefix IS `attributionContext`'s -- the writer is shell and the reader "
  + "is JavaScript, so nothing but this comparison can keep them in step", () => {
  const script = readFileSync(DOOR, "utf8");
  const declared = /^ATTRIBUTION_CONTEXT_PREFIX=(\S+)$/m.exec(script);
  assert.ok(declared, "the door must declare the prefix on one readable line");
  assert.equal(declared[1], ATTRIBUTION_CONTEXT_PREFIX);
  assert.ok(script.includes('-f "context=${ATTRIBUTION_CONTEXT_PREFIX}${session}"'),
    "the posted context must be built from that constant and the session, not spelled again");
  assert.equal(attributionContext("reviewer-2"), "review/reviewer-2");
});
