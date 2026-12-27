/** Orders for pull requests from their reviews and merge state: the action a verdict takes, a labelled session's refusal, a pipeline's review, and conflicts. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { comparablePrFiles } from "../../work-gate/vocabulary.ts";
import { reviewBlocked, pipelineCodeownerReviewMissing } from "../../work-gate/causes/pr-reviews.ts";
import { conflictedPrs, conflictStateOf, reviewStateOf, REVIEW_STATE } from "../../work-gate/pr-state.ts";
import { readPrs } from "../../work-gate/reads/read-memo-and-exit.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { greenUnheldPrNumbers as greenUnheldNumbers } from "../../work-gate/causes/pr-checks.ts";
import { mergeConflictOrders } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { ready } from "./gate-builders-fixture.ts";
import type { NumberedRow } from "./index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("#2084: an UNRECOGNISED decision BLOCKS -- the `!== never` shape, and the value nobody has seen", () => {
  const reviewState = reviewStateOf(ready(1, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET"));
  assert.equal(reviewState.code, REVIEW_STATE.UNRECOGNISED);
  assert.notEqual(reviewState.code, REVIEW_STATE.APPROVED);
  assert.deepEqual(reviewBlocked([ready(1, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET")], ["gate"])
    .map((r) => r.number), [1], "and it reaches somebody rather than passing quietly");
});

test("#2084: an EMPTY decision is NOT an approval -- the #1968 state has its own name", () => {
  for (const empty of ["", null]) assertEmptyDecisionIsNoDecision(empty);
  assert.equal(new Set(Object.values(REVIEW_STATE)).size, 6, "and the six are genuinely distinct");
});

function assertEmptyDecisionIsNoDecision(empty: string | null) {
  const reviewState = reviewStateOf(ready(1, empty));
  assert.equal(reviewState.code, REVIEW_STATE.NO_DECISION);
  assert.notEqual(reviewState.code, REVIEW_STATE.APPROVED);
  assert.match(reviewState.why, /#1968 state/);
}

const pipelinePr = (n: number, files: string[], extra: Record<string, unknown> = {}) =>
  ({ number: n, files: files.map((path) => ({ path })), changedFiles: files.length,
    author: { login: "a11ign-ai-workers" }, reviews: [], ...extra });

test("#1959 retired: an open PR touching a pipeline path with no code-owner review is NOT named", () => {
  const pr = pipelinePr(10, [".github/workflows/release.yml"]);
  assert.deepEqual(pipelineCodeownerReviewMissing([pr], comparablePrFiles([pr])), [],
    "the pipeline lane's owner has no login the gate can read: an App cannot be a code owner (a11ign#4981)");
});

test("#1959: the declaration is still FINISH (never withheld by a drain) and an ACTION cause (not in JUDGMENT_CAUSES)", () => {
  assert.ok(CAUSES.includes("pr-codeowner-review-missing"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!START_CAUSES.includes("pr-codeowner-review-missing"),
    "FINISH: the pull request already exists, and a drain is the window where leaving it unreviewed until "
    + "#1756's flip lands would cost most");
  assert.ok(!JUDGMENT_CAUSES.includes("pr-codeowner-review-missing"),
    "ACTION: the causeKey already carries the waiting set, so a review that clears one PR mints a new key");
});

/**
 * #2203's own shape: green, unheld, not a draft, approved, armed -- and DIRTY. The two merge fields are the
 * only thing that distinguishes it from a pull request that is merely waiting, and until this row no line
 * of the gate asked for either.
 * @param n the pull request number
 * @param labels label names to put on the pull request
 */
function conflicted(n: number, labels: string[] = ["session:worker-tooling"]) {
  return { ...ready(n, "APPROVED", labels), mergeStateStatus: "DIRTY", mergeable: "CONFLICTING" };
}

test("#2209 `mergeStateStatus` and `mergeable` ride on readPrs's existing call -- the fixture and the org agree", () => {
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  assert.equal(calls.length, 1, "one call, or the fields stopped being free");
  const fields = new Set(String(calls[0][calls[0].indexOf("--json") + 1]).split(","));
  assert.ok(fields.has("mergeStateStatus"), "the conflict predicate reads this");
  assert.ok(fields.has("mergeable"), "and this");
  assert.ok(fields.has("reviewDecision"), "and the #2084 field is still there");
});

test("#2209 a CONFLICTING pull request is not one that should be merging; a merely blocked one still is", () => {
  const blocked = { ...ready(2, "REVIEW_REQUIRED"), mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE" };
  assert.deepEqual(greenUnheldNumbers([conflicted(1), blocked], ["gate"]), [2],
    "the conflicting one leaves; the control -- MERGEABLE, blocked on something else -- must stay");
});

test("#2209 an unlabelled conflicted PR falls back to product-manager, never to nobody", () => {
  const orders = mergeConflictOrders(conflictedPrs([conflicted(7, [])], ["gate"]));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].session, "product-manager");
  assert.match(orders[0].prompt, /names no session/);
});

test("#2209 the conflict cause and pr-review-blocked PARTITION one population -- no PR is named by both", () => {
  const both = { ...conflicted(9), reviewDecision: "REVIEW_REQUIRED" };
  assert.deepEqual(reviewBlocked([both], ["gate"]), [],
    "a conflicted PR is the author's rebase first; the review question comes back after it");
  assert.deepEqual(conflictedPrs([both], ["gate"]).map((p: NumberedRow) => p.number), [9]);
});

test("#2209 an UNREAD merge state is not read as mergeable, and not read as a conflict", () => {
  const absent = ready(4, "APPROVED");
  const unknown = { ...ready(6, "APPROVED"), mergeStateStatus: "UNKNOWN", mergeable: "UNKNOWN" };
  assert.equal(conflictStateOf(absent), "UNREAD");
  assert.equal(conflictStateOf(unknown), "UNREAD");
  assert.equal(conflictStateOf({ mergeStateStatus: "CLEAN" }), "NOT_CONFLICTING");
  assert.equal(conflictStateOf({ mergeable: "CONFLICTING" }), "CONFLICTING", "either field is enough");
  assert.equal(conflictStateOf({ mergeStateStatus: "DIRTY" }), "CONFLICTING");
  assert.deepEqual(greenUnheldNumbers([absent, unknown], ["gate"]), [4, 6]);
  assert.deepEqual(conflictedPrs([absent, unknown], ["gate"]), []);
});
