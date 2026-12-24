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
import { refusalLifted } from "../review/review-verdict.ts";
import { type Scenario, NEEDS_JQ, DOOR, EXIT_MALFORMED, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED, FIRST, AFTER_MERGE_OF_MAIN, NEW_WORK, NEW_WORK_EQUAL, reviewAt, posted, runDoor } from "./door-second-review/second-review-fixture.ts";

test("2(a) the #3033 shape: reviews at f3879426 and c7764afb, whose commits differ only by a merge of main, refuse the next review", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [
      reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" }),
      reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:56:26Z" }),
      reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T18:12:56Z" }),
    ],
  });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), [], "NOTHING was posted");
  assert.deepEqual(calls.filter((c) => c.includes("/statuses/")), [], "and nothing was attributed");
});

test("1: the refusal names which review stands, its time and its state", { skip: NEEDS_JQ }, () => {
  const { stderr } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T18:12:56Z" }), reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "APPROVED", when: "2026-10-02T18:22:44Z" })],
  });
  assert.match(stderr, /APPROVED at 2026-10-02T18:22:44Z/, "the NEWEST one is named");
  assert.match(stderr, /https:\/\/example\/pull\/7#review-2026-10-02T18:22:44Z/);
  assert.match(stderr, /NOT POSTED: approved at equal patch\./, "a standing APPROVED is reported as the head's verdict (A11-482)");
  assert.match(stderr, /end your turn with the line "approved at equal patch"/);
});

test("A11-482: an APPROVED at an earlier commit with an equal patch (a rebase onto main) reads `approved at equal patch`, names both commits, and posts nothing", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-02T18:12:56Z" })] });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.match(stderr, new RegExp(`approved at equal patch\\. #7's APPROVED review at ${FIRST.slice(0, 8)} .* stands for head ${AFTER_MERGE_OF_MAIN.slice(0, 8)}`));
  assert.deepEqual(posted(calls), []);
});

test("A11-482: a standing CHANGES_REQUESTED keeps its refusal, and says the refused copy is kept, not a seat", { skip: NEEDS_JQ }, () => {
  const { status, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" })] });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.match(stderr, /already has a review at an equal patch: CHANGES_REQUESTED/);
  assert.match(stderr, /a refused copy is kept beside it/);
  assert.doesNotMatch(stderr, /product-manager/);
  assert.doesNotMatch(stderr, /approved at equal patch/);
});

test("A11-482: the door names no `product-manager` anywhere, a seat ticket mode does not have", () => {
  assert.doesNotMatch(readFileSync(DOOR, "utf8"), /product-manager/);
});

test("2(a) alone: an EARLIER commit with an equal patch is enough, with no review at the head's own commit", { skip: NEEDS_JQ }, () => {
  const { status, calls } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" })] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.equal(calls.filter((c) => c.includes("/compare/")).length, 2, "the head's diff and the review's, both from the compare API");
  assert.deepEqual(posted(calls), []);
});

function assertSecondReviewRefused(scenario: Scenario): void {
  const { status, calls } = runDoor(scenario);
  assert.equal(status, EXIT_SECOND_REVIEW, scenario.verdict);
  assert.deepEqual(posted(calls), [], scenario.verdict);
}

test("1: a CHANGED verdict is refused as a repeated one is", { skip: NEEDS_JQ }, () => {
  const reviews = [reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-02T18:12:56Z" })];
  for (const verdict of ["convinced", "not-convinced"] as const) assertSecondReviewRefused({ head: AFTER_MERGE_OF_MAIN, reviews, verdict });
});

test("1: the code is not `0` and not the `2` of a malformed call", () => {
  assert.notEqual(EXIT_SECOND_REVIEW, 0);
  assert.notEqual(EXIT_SECOND_REVIEW, EXIT_MALFORMED);
  assert.notEqual(EXIT_UNDETERMINED, EXIT_SECOND_REVIEW, "and could-not-tell is its own answer");
});

test("2(b) CONTROL: a review at an older head whose patch DIFFERS from the current head's posts normally", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: NEW_WORK, reviews: [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" })] });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1, "the author pushed work, so this is a first review of it");
  assert.match(posted(calls)[0], /--approve/);
});

test("2(c) CONTROL: a pull request with no review yet posts normally", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
  assert.equal(calls.filter((c) => c.includes("/compare/")).length, 0, "nothing to compare, so nothing was fetched");
});

function assertStateDoesNotRefuse(state: string): void {
  const { status, calls } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: AFTER_MERGE_OF_MAIN, state, when: "2026-10-02T18:12:56Z" })] });
  assert.equal(status, 0, state);
  assert.equal(posted(calls).length, 1, state);
}

test("only the states the door posts stand: a DISMISSED or COMMENTED review at an equal patch does not refuse", { skip: NEEDS_JQ }, () => {
  for (const state of ["DISMISSED", "COMMENTED"]) assertStateDoesNotRefuse(state);
});

function assertReadFailureUndetermined(failing: Scenario["failing"]): void {
  const { status, calls, stderr } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-02T17:48:57Z" })],
    failing,
  });
  assert.equal(status, EXIT_UNDETERMINED, failing);
  assert.deepEqual(posted(calls), [], failing);
  assert.match(stderr, /could not tell whether #7 already has a review/, failing);
}

test("a read that fails is COULD-NOT-TELL, not `no review`: nothing is posted and the code is its own", { skip: NEEDS_JQ }, () => {
  for (const failing of ["reviews", "compare"] as const) assertReadFailureUndetermined(failing);
});

const READ_CHECKS = (calls: string[]) => calls.filter((c) => c.includes("/check-runs"));
const REFUSED_AT_FIRST = [reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-03T10:02:16Z" })];
const RED_AT_FIRST = { [FIRST]: ["ts / run", "gate"] };

function assertPostsVerdict(verdict: Scenario["verdict"]): void {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST, failedChecks: RED_AT_FIRST, verdict });
  assert.equal(status, 0, `${verdict}: ${stderr}`);
  assert.equal(posted(calls).length, 1, verdict);
  assert.match(posted(calls)[0], verdict === "convinced" ? /--approve/ : /--request-changes/);
  assert.equal(calls.filter((c) => c.includes("/compare/")).length, 2, "the case IS in the equal-patch population: both diffs were compared and equal");
}

test("3199 (1)(a) POSITIVE: a CHANGES_REQUESTED at an older commit, equal patch, a failing check there and none at the head, posts either verdict", { skip: NEEDS_JQ }, () => {
  for (const verdict of ["convinced", "not-convinced"] as const) assertPostsVerdict(verdict);
});

test("3199 (3) no human dismissal is in the path: the door posts the approval and never calls a `dismissals` endpoint", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST, failedChecks: RED_AT_FIRST });
  assert.equal(status, 0, stderr);
  assert.match(posted(calls)[0], /--approve/);
  assert.deepEqual(calls.filter((c) => /dismissals/.test(c)), [], "no review was dismissed by anyone");
});

test("3199 (5b) NEGATIVE: the older commit's checks were all green (the #3033 shape) is refused", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST, failedChecks: {} });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
});

test("3199 (5c) NEGATIVE: the head still fails a check is refused", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST,
    failedChecks: { ...RED_AT_FIRST, [AFTER_MERGE_OF_MAIN]: ["ts / run"] } });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
});

test("3199 (5d) NEGATIVE: the earlier verdict was APPROVED, however red the older commit, is refused", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-03T10:02:16Z" })], failedChecks: RED_AT_FIRST });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
  assert.deepEqual(READ_CHECKS(calls), [], "an approval is refused without reading a check: nothing could lift it");
});

test("3199 (5e) NEGATIVE: a check-runs read that fails is COULD-NOT-TELL, exit 4, and nothing is posted", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST, failedChecks: RED_AT_FIRST, failing: "checks" });
  assert.equal(status, EXIT_UNDETERMINED, stderr);
  assert.deepEqual(posted(calls), []);
  assert.match(stderr, /could not tell whether #7 already has a review/);
});

test("3199 (5) a refusal that is lifted does not hide a LATER review at the same patch: a newer CHANGES_REQUESTED at an all-green commit still refuses", { skip: NEEDS_JQ }, () => {
  const { status, calls } = runDoor({
    head: AFTER_MERGE_OF_MAIN,
    reviews: [...REFUSED_AT_FIRST, reviewAt({ commit: NEW_WORK_EQUAL, state: "CHANGES_REQUESTED", when: "2026-10-03T10:30:00Z" })],
    failedChecks: RED_AT_FIRST,
  });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
});

test("3199 (4) cost: the common path adds no call, and the equal-patch path reads one run list per commit compared", { skip: NEEDS_JQ }, () => {
  assert.deepEqual(READ_CHECKS(runDoor({ head: AFTER_MERGE_OF_MAIN }).calls), [], "no review at all");
  assert.deepEqual(READ_CHECKS(runDoor({ head: NEW_WORK, reviews: REFUSED_AT_FIRST, failedChecks: RED_AT_FIRST }).calls), [],
    "a review at a DIFFERENT patch: no equal-patch refusal, so no check read");
  assert.deepEqual(READ_CHECKS(runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: AFTER_MERGE_OF_MAIN, state: "CHANGES_REQUESTED", when: "2026-10-03T10:02:16Z" })] }).calls), [],
    "a refusal AT the head itself: same commit, same checks, nothing to compare");
  const lifted = READ_CHECKS(runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST, failedChecks: RED_AT_FIRST }).calls);
  assert.equal(lifted.length, 2, "the refused commit, then the head");
  assert.ok(lifted[0].includes(FIRST.slice(0, 8)) && lifted[1].includes(AFTER_MERGE_OF_MAIN), lifted.join("\n"));
  assert.equal(READ_CHECKS(runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: REFUSED_AT_FIRST, failedChecks: {} }).calls).length, 1,
    "an all-green refused commit is the #3033 shape: the head is not read");
  const twice = READ_CHECKS(runDoor({ head: AFTER_MERGE_OF_MAIN, failedChecks: RED_AT_FIRST,
    reviews: [...REFUSED_AT_FIRST, reviewAt({ commit: FIRST, state: "CHANGES_REQUESTED", when: "2026-10-03T10:10:00Z" })] }).calls);
  assert.equal(twice.length, 2, "two refusals at ONE commit are one commit compared");
});

test("3199 the door and the gate share ONE decider: every case of the table gets the same answer from `refusalLifted` and from the door", { skip: NEEDS_JQ }, () => {
  const table: { name: string; state: string; failingThen: string[]; failingNow: string[] }[] = [
    { name: "#3154", state: "CHANGES_REQUESTED", failingThen: ["ts / run", "gate"], failingNow: [] },
    { name: "#3033, all green", state: "CHANGES_REQUESTED", failingThen: [], failingNow: [] },
    { name: "head still failing", state: "CHANGES_REQUESTED", failingThen: ["ts / run"], failingNow: ["ts / run"] },
    { name: "an approval", state: "APPROVED", failingThen: ["ts / run"], failingNow: [] },
  ];
  const outcomes = table.map(({ name, state, failingThen, failingNow }) => {
    const { status } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [reviewAt({ commit: FIRST, state, when: "2026-10-03T10:02:16Z" })],
      failedChecks: { [FIRST]: failingThen, [AFTER_MERGE_OF_MAIN]: failingNow } });
    const lifted = refusalLifted({ refused: state === "CHANGES_REQUESTED", failingThen, failingNow });
    assert.equal(status === 0, lifted, `${name}: the door ${status === 0 ? "posts" : "refuses"} and the decider says lifted=${lifted}`);
    return lifted;
  });
  assert.deepEqual(outcomes, [true, false, false, false], "the positive control occurs in its own population, and each negative is its own fact");
});

test("3199 the decider lifts nothing on a read it did not get", () => {
  assert.equal(refusalLifted({ refused: true, failingThen: null, failingNow: [] }), false, "an unread refused commit is not a green one");
  assert.equal(refusalLifted({ refused: true, failingThen: ["x"], failingNow: undefined }), false, "an unread head is not a green one");
});
