/**
 * agent-org#1667: A SAME-REPOSITORY PULL REQUEST WITH A `session:` LABEL THAT `reviewTrustOf` CLASSES OUTSIDE IS A SESSION'S OWN, AND THE GATE SAYS SO.
 *
 * With `prs.ownerRouting` ON, `withholdOutsideFollowUps` drops every follow-up of an OUTSIDE pull request but its review, so a not-convinced verdict
 * on a session's own pull request (opened under an account the host does not declare) wakes nobody. With `reviews.outsideSessionPr` ON too, the one
 * verdict whose only finding is that no CI Acceptance run is available is kept and addressed to the reader (`ownerOfPr`), and the signal
 * `session-pr-classed-outside` counts each such pull request classed OUTSIDE for `SESSION_PR_OUTSIDE_MINUTES`. With the flag OFF, both are as they were.
 *
 * THE ORDER PATH IS `decide`, as in `pr-owner-routing.test.ts`: the withholding is its last step. Every wake is run against the flag-off control, where
 * the same verdict is withheld, so an empty result with the flag on is the filter's and not an empty fixture's.
 *
 * MUTATIONS (run by hand, recorded on the row): (a) keeping every verdict, not only the no-run one, turns the mixed-findings test red; (b) classing a
 * declared-login pull request OUTSIDE turns the declared-login control red; (c) the signal reading 9 minutes as 10 turns the clock test red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { classedOutsideSessionPrs, onlyNoAcceptanceRun, sessionPrOutsideNow } from "../../work-gate/outside-session-pr.ts";
import { MACHINERY_SIGNALS, SESSION_PR_OUTSIDE_MINUTES, sessionPrOutsideReading, sessionPrOutsideReadings } from "../../org-health/hold-and-rerun-readings.ts";
import { STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { machineryValues } from "../../org-health.ts";
import { OUTSIDE, INSIDE, reviewTrustOf, type DeclaredIdentities } from "../../review/review-trust.ts";
import { CHAIRMAN_LOGINS } from "../../work-gate/vocabulary.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import type { PullRequestFixture } from "./outside-session-pr.types.ts";
import { QUIET_CANARY_FACTS } from "../../org-health.test.support.ts";

const NOW = Date.parse("2026-10-17T09:00:00Z");
const HEAD = "ab698778cafe0000";
/** The identities the org declares, passed in so the test does not read the host. `worker-account-1667` is NOT among them. */
const IDENTITIES: DeclaredIdentities = { exact: [...CHAIRMAN_LOGINS, "a11ign-ai-workers"], pattern: [] };
const SESSION = "worker-agent-org-1667";

const SETTLED = (name: string, conclusion = "SUCCESS") => ({
  name, status: "COMPLETED", conclusion, startedAt: "2026-10-17T07:00:00Z", completedAt: "2026-10-17T07:05:00Z",
});
const GREEN = [SETTLED("lint"), SETTLED("typecheck"), SETTLED("test"), SETTLED("gate")];

/** A same-repository pull request whose author the host does NOT declare: the session's own work, classed OUTSIDE by `reviewTrustOf`. */
const UNDECLARED_AUTHOR = { isCrossRepository: false, author: { login: "worker-account-1667" } };
/** A same-repository pull request a declared identity opened: INSIDE, the control that a declared login is never classed OUTSIDE. */
const DECLARED_AUTHOR = { isCrossRepository: false, author: { login: "a11ign-ai-workers" } };
/** A fork: its head is not in the repository. */
const FORK_AUTHOR = { isCrossRepository: true, author: { login: "some-stranger" } };

const SESSION_LABEL = { name: `${SESSION_PREFIX}${SESSION}` };

const prOf = (number: number, over: PullRequestFixture = {}): PullRequestFixture => ({
  number, repo: "a11ign/agent-org", repoKey: "agent-org", headRefOid: HEAD, headRefName: `contrib-branch-${number}`, isDraft: false,
  statusCheckRollup: GREEN, updatedAt: "2026-10-17T08:30:00Z", mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED",
  labels: [SESSION_LABEL], closingIssuesReferences: [], comments: [], reviews: [], reviewDecision: "REVIEW_REQUIRED", ...UNDECLARED_AUTHOR, ...over,
});

test("the signal is a standard machinery signal, named as the row names it", () => {
  assert.equal(MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE, "session-pr-classed-outside");
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes("session-pr-classed-outside"));
});

test("the wake reads only a body whose every finding is the missing Acceptance run", () => {
  assert.equal(onlyNoAcceptanceRun("Not convinced: x\n\n- no CI Acceptance run is available for this head."), true, "POSITIVE: the one finding is the missing run");
  assert.equal(onlyNoAcceptanceRun("Not convinced: x\n\n1. No CI Acceptance run is available."), true, "POSITIVE: a numbered finding counts too");
  assert.equal(onlyNoAcceptanceRun("Not convinced: x\n\n- no CI Acceptance run is available.\n- the test does not reach the gate."), false, "NEGATIVE: a second finding is not only the missing run");
  assert.equal(onlyNoAcceptanceRun("Not convinced: no CI Acceptance run is available, and the test is wrong."), false, "NEGATIVE: the phrase in prose is not a finding");
  assert.equal(onlyNoAcceptanceRun("Not convinced: the acceptance is not met."), false, "NEGATIVE: no findings at all is not woken on");
});

test("CLASSING: a same-repository labelled pull request by an undeclared author is OUTSIDE; a declared author, a fork and an unlabelled one are not", () => {
  const declared = prOf(1, { ...DECLARED_AUTHOR });
  const fork = prOf(2, { ...FORK_AUTHOR });
  const unlabelled = prOf(3, { labels: [] });
  const own = prOf(4);
  assert.equal(reviewTrustOf(own as never, IDENTITIES), OUTSIDE, "the session's own pull request reads OUTSIDE, which is the defect");
  assert.equal(reviewTrustOf(declared as never, IDENTITIES), INSIDE, "CONTROL: a declared login is INSIDE");
  const classed = classedOutsideSessionPrs([declared, fork, unlabelled, own], IDENTITIES).map((pr) => pr.number);
  assert.deepEqual(classed, [4], "only the labelled, same-repository, undeclared pull request is classed; the three controls are not");
});

test("SIGNAL: the reader names a classed pull request only with the flag on, and null when the pull requests are unread", () => {
  const prs = [prOf(1647)];
  assert.deepEqual(sessionPrOutsideNow({ on: true, prs, declared: IDENTITIES }), [{ number: 1647, author: "worker-account-1667", session: SESSION }]);
  assert.equal(sessionPrOutsideNow({ on: false, prs, declared: IDENTITIES }), null, "flag off is null, so the canary keeps its clocks and trips nothing");
  assert.equal(sessionPrOutsideNow({ on: true, prs: null, declared: IDENTITIES }), null, "unread is null, not zero");
});

/**
 * The facts a machinery read takes, with only the classed-OUTSIDE pull requests varying.
 * @param outside the numbers of the pull requests classed OUTSIDE, or null when the pull requests are unread
 */
const facts = (outside: number[] | null) => ({ ...QUIET_CANARY_FACTS, sessionPrOutside: outside });

test("CLOCK: the signal counts a pull request classed OUTSIDE at 10 minutes and not at 9", () => {
  assert.equal(SESSION_PR_OUTSIDE_MINUTES, 10);
  const T0 = Date.parse("2026-10-17T09:00:00Z");
  const first = machineryValues({ facts: facts([1647]), since: T0 - 60_000, now: T0, memo: {} });
  assert.equal(first.values[MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE], 0, "a first sighting has no age");
  const beforeLimit = machineryValues({ facts: facts([1647]), since: T0, now: T0 + 9 * 60_000, memo: first.memo });
  assert.equal(beforeLimit.values[MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE], 0, "at 9 minutes it does not trip");
  const atLimit = machineryValues({ facts: facts([1647]), since: T0 + 9 * 60_000, now: T0 + 10 * 60_000, memo: first.memo });
  assert.equal(atLimit.values[MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE], 1, "at 10 minutes it trips");
});

/**
 * A classed-OUTSIDE pull request, named by number, author and session, and the minute it was first classed.
 * @param since the time the pull request was first classed OUTSIDE, in milliseconds
 */
const named = (since: number) => ({ number: 1647, author: "worker-account-1667", session: SESSION, since });

test("NAMED READING: a classed pull request trips at 10 minutes, named by author and session; at 9 it is clear; OFF is no reading; unread is unknown", () => {
  const at = (minutes: number) => NOW - minutes * 60_000;
  const tripped = sessionPrOutsideReadings({ now: NOW, enabled: true, prs: [named(at(11))] });
  assert.equal(tripped.length, 1);
  assert.equal(tripped[0].status, "tripped", "POSITIVE CONTROL: a pull request classed OUTSIDE for 11 minutes trips");
  assert.equal(tripped[0].signal, MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE);
  assert.match(tripped[0].detail, /#1647 by worker-account-1667 as worker-agent-org-1667, 11 min/, "the detail names the pull request, its author and its session");
  const clear = sessionPrOutsideReadings({ now: NOW, enabled: true, prs: [named(at(9))] });
  assert.equal(clear[0].status, "clear", "NEGATIVE CONTROL: at 9 minutes it is clear");
  const off = sessionPrOutsideReadings({ now: NOW, enabled: false, prs: [named(at(11))] });
  assert.deepEqual(off, [], "OFF gives no reading at all, so no order");
  assert.equal(sessionPrOutsideReadings({ now: NOW, enabled: true, prs: null })[0].status, "unknown", "a refused read is unknown, not clear");
});

test("NAMED READING, CONTROL: a declared-login pull request beside a classed one is not named", () => {
  const prs = [prOf(1647), prOf(1648, { ...DECLARED_AUTHOR })];
  const named = sessionPrOutsideNow({ on: true, prs, declared: IDENTITIES }) ?? [];
  const reading = sessionPrOutsideReading({ now: NOW, prs: named.map((pr) => ({ ...pr, since: NOW - 11 * 60_000 })) });
  assert.equal(reading.status, "tripped");
  assert.match(reading.detail, /#1647 by/, "POSITIVE CONTROL: the undeclared-author pull request is named");
  assert.doesNotMatch(reading.detail, /#1648/, "NEGATIVE CONTROL: the declared-author pull request is not named");
});

test("CLOCK: a pull request classed OUTSIDE by a declared-login or a fork is never counted", () => {
  const prs = [prOf(1648, { ...DECLARED_AUTHOR }), prOf(1649, { ...FORK_AUTHOR })];
  assert.deepEqual(sessionPrOutsideNow({ on: true, prs, declared: IDENTITIES }), []);
  const T0 = Date.parse("2026-10-17T09:00:00Z");
  const seen = machineryValues({ facts: { ...QUIET_CANARY_FACTS, sessionPrOutside: [] }, since: T0 - 60_000, now: T0, memo: {} });
  const later = machineryValues({ facts: { ...QUIET_CANARY_FACTS, sessionPrOutside: [] }, since: T0, now: T0 + 60 * 60_000, memo: seen.memo });
  assert.equal(later.values[MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE], 0, "an empty list counts nothing, however long");
});
