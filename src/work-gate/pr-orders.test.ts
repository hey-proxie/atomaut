// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here runs `gh`; the pull requests are literal objects and the chairman's write is made on the fake code host's world.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { stallReasonOf, reviewGateOf } from "./pr-orders/pr-gate-readings.ts";
import { perPullRequestOrders, isSettledGreenOf, unrequiredRedOf } from "./pr-orders.ts";
import { clearedByOf, checkMarkersOf } from "./review-gate.ts";
import { subjectRef } from "../review/review-attribution.ts";
import { reviewGatedUnaskedReading, REVIEW_GATED_MINUTES } from "../org-health/overdue-readings.ts";
import { reviewGatedFacts } from "./org-health.ts";
import { forgetActivation } from "../plugins/active.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-16T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const MOVED = "fedcba9876543210fedcba9876543210fedcba98";
const REQUIRED = null;

const red = (name: string) => ({ name, status: "COMPLETED", conclusion: "FAILURE", completedAt: new Date(NOW - 3 * HOUR).toISOString() });
const green = (name: string) => ({ name, status: "COMPLETED", conclusion: "SUCCESS", completedAt: new Date(NOW - 3 * HOUR).toISOString() });

/**
 * a ready pull request whose `changeset` and `gate` checks are red, with the given markers read at `checkMarkersHead`
 *
 * @param options the pull request's fields, each optional
 * @param options.rollup the check runs on the head, red by default
 * @param options.markers the marker each check name carries, as it was read
 * @param options.markersHead the head the markers were read at
 * @param options.head the head the pull request is at
 * @param options.isDraft whether the pull request is a draft
 */
function pullRequest({ rollup = [red("changeset"), red("gate")], markers = { changeset: "review", gate: "review" }, markersHead = HEAD, head = HEAD, isDraft = false }:
  { rollup?: any[]; markers?: Record<string, string>; markersHead?: string; head?: string; isDraft?: boolean } = {}) {
  return { number: 5528, repo: "a11ign/a11ign", repoKey: "a11ign/a11ign", isDraft, headRefOid: head,
    statusCheckRollup: rollup, reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED", labels: [],
    author: { login: "a11ign-bot" }, comments: [], files: [{ path: "src/a.ts", additions: 3, deletions: 1 }], changedFiles: 1,
    checkMarkers: markers, checkMarkersHead: markersHead };
}

const reviewerOrderFor = (pr: any, orders: any[]) => orders.some((o) => o.cause === "draft-awaiting-verdict" && o.subject === `pr-${subjectRef(pr.repoKey, pr.number)}`);
const checksFailingOrderFor = (orders: any[]) => orders.some((o) => o.cause === "pr-checks-failing");

test("(a) a failing check whose remedy is a review is awaiting-review, with a reviewer ordered at the head and no pr-checks-failing", () => {
  const pr = pullRequest();
  assert.equal(stallReasonOf(pr, REQUIRED, NOW), "awaiting-review");
  const orders = perPullRequestOrders([pr], REQUIRED, { baseTip: null, now: NOW });
  assert.equal(reviewerOrderFor(pr, orders), true);
  assert.equal(checksFailingOrderFor(orders), false);
  assert.ok(orders.some((o) => o.causeKey?.includes(HEAD.slice(0, 8))), "the reviewer's order is keyed on the head");
});

test("(b) a red check with no marker is red and pr-checks-failing, as before", () => {
  const pr = pullRequest({ markers: {} });
  assert.equal(stallReasonOf(pr, REQUIRED, NOW), "red");
  assert.equal(checksFailingOrderFor(perPullRequestOrders([pr], REQUIRED, { baseTip: null, now: NOW })), true);
});

test("(c) one failing marked review and one failing unmarked check is red and pr-checks-failing", () => {
  const pr = pullRequest({ rollup: [red("changeset"), red("ts / run")], markers: { changeset: "review" } });
  assert.equal(reviewGateOf(pr, REQUIRED), null);
  assert.equal(stallReasonOf(pr, REQUIRED, NOW), "red");
  assert.equal(checksFailingOrderFor(perPullRequestOrders([pr], REQUIRED, { baseTip: null, now: NOW })), true);
});

test("(e) a head that moved since the review is unmarked at the new head, so it is red again", () => {
  const pr = pullRequest({ head: MOVED, markersHead: HEAD });
  assert.equal(reviewGateOf(pr, REQUIRED), null);
  assert.equal(stallReasonOf(pr, REQUIRED, NOW), "red");
  assert.equal(checksFailingOrderFor(perPullRequestOrders([pr], REQUIRED, { baseTip: null, now: NOW })), true);
});

test("a marker naming an act the gate does not know (`edit`) is no marker", () => {
  assert.equal(clearedByOf("Cleared-by: edit"), null);
  assert.equal(clearedByOf("Please wait.\nCleared-by: review"), "review");
  assert.equal(clearedByOf("A line that quotes Cleared-by: review inside a sentence"), null);
  assert.equal(clearedByOf(null), null);
});

test("the marker is read from each check's newest run only", () => {
  const markers = checkMarkersOf([
    { id: 10, name: "gate", summary: "Cleared-by: review" },
    { id: 11, name: "gate", summary: "re-run without the marker" },
    { id: 12, name: "changeset", summary: "Cleared-by: human" },
  ]);
  assert.deepEqual(markers, { changeset: "human" });
});

test("review-gated-unasked: a red review-gated pull request with no reviewer ordered for two hours is reported, one hour is not", () => {
  const pr = pullRequest();
  const facts = reviewGatedFacts([pr], [], REQUIRED);
  assert.deepEqual(facts.map((f) => f.number), [5528]);
  assert.equal(facts[0].reviewerOrdered, false);
  const subject = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const orderAt = (head: string) => ({ cause: "draft-awaiting-verdict", subject, causeKey: `agent-x/draft-awaiting-verdict/${subject}/${head.slice(0, 8)}` });
  assert.equal(reviewGatedFacts([pr], [orderAt(HEAD)], REQUIRED)[0].reviewerOrdered, true);

  const moved = pullRequest({ head: MOVED, markersHead: MOVED });
  assert.equal(reviewGatedFacts([moved], [orderAt(HEAD)], REQUIRED)[0].reviewerOrdered, false, "an order at the old head is not counted at the new one");
  assert.equal(reviewGatedFacts([moved], [orderAt(MOVED)], REQUIRED)[0].reviewerOrdered, true, "an order at the new head is counted");
  const movedFacts = reviewGatedFacts([moved], [orderAt(HEAD)], REQUIRED);
  assert.equal(reviewGatedUnaskedReading({ now: NOW, prs: movedFacts.map((f) => ({ ...f, redSince: NOW - 3 * HOUR })) }).status, "tripped");
  assert.equal(REVIEW_GATED_MINUTES, 120);

  const twoHoursAgo = NOW - 2 * HOUR - 1000;
  const oneHourAgo = NOW - HOUR;
  const tripped = reviewGatedUnaskedReading({ now: NOW, prs: [{ number: 5528, redSince: twoHoursAgo, reviewerOrdered: false }] });
  assert.equal(tripped.status, "tripped");
  const quiet = reviewGatedUnaskedReading({ now: NOW, prs: [{ number: 5528, redSince: oneHourAgo, reviewerOrdered: false }] });
  assert.equal(quiet.status, "clear");
});

const LAB_144 = { statusCheckRollup: [green("gate"), green("refusalOwners"), green("checks (own)"), red("checks (cross-repo)")] };
const LAB_REQUIRED = ["gate", "refusalOwners", "checks (own)"];

test("A11-175: settledGreenOf counts only the required checks, and every check when the list is null or empty", () => {
  assert.equal(isSettledGreenOf(LAB_144, null), false, "with no list every check counts, so the red unrequired one holds it: the incident");
  assert.equal(isSettledGreenOf(LAB_144), false, "the list defaults to none read");
  assert.equal(isSettledGreenOf(LAB_144, []), false, "a branch that requires nothing counts every check, as the board's failing checks do");
  assert.equal(isSettledGreenOf(LAB_144, LAB_REQUIRED), true, "the required checks are green and the red one is not required");
  const running = { statusCheckRollup: [green("gate"), { name: "checks (own)", status: "IN_PROGRESS", conclusion: null }, red("checks (cross-repo)")] };
  assert.equal(isSettledGreenOf(running, ["gate", "checks (own)"]), false, "a required check still running has not settled");
  assert.equal(isSettledGreenOf({ statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }, green("checks (own)")] }, LAB_REQUIRED.slice(0, 1)), false, "a required check that failed holds it");
  assert.equal(isSettledGreenOf({ statusCheckRollup: [green("gate")] }, LAB_REQUIRED), false, "a required check that has not reported is not settled");
  assert.equal(isSettledGreenOf({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS", conclusion: null }, red("checks (cross-repo)")] }, ["checks (own)"]), false, "none of the required checks has reported");
  const rerun = { statusCheckRollup: [{ ...red("checks (own)"), completedAt: new Date(NOW - 5 * HOUR).toISOString() }, green("checks (own)"), green("gate")] };
  assert.equal(isSettledGreenOf(rerun, ["checks (own)", "gate"]), true, "the newest run of a required check is the one that counts");
});

test("A11-175: unrequiredRedOf names the checks that failed and are not required, once each, and none when every check counts", () => {
  assert.deepEqual(unrequiredRedOf(LAB_144, LAB_REQUIRED), ["checks (cross-repo)"]);
  assert.deepEqual(unrequiredRedOf(LAB_144, null), [], "with no list every check counts, so none is left out");
  assert.deepEqual(unrequiredRedOf(LAB_144, []), []);
  assert.deepEqual(unrequiredRedOf({ statusCheckRollup: [green("gate"), { name: "checks (cross-repo)", status: "IN_PROGRESS", conclusion: null }] }, ["gate"]), [], "an unrequired check still running is not red");
  assert.deepEqual(unrequiredRedOf({ statusCheckRollup: [red("gate"), green("lint")] }, ["lint"]), ["gate"]);
  const twice = { statusCheckRollup: [red("checks (cross-repo)"), red("checks (cross-repo)"), green("gate")] };
  assert.deepEqual(unrequiredRedOf(twice, ["gate"]), ["checks (cross-repo)"]);
});
