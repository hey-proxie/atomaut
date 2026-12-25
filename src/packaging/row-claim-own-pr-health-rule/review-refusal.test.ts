// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * #2126: a claim refused while an open pull request stands at CHANGES_REQUESTED, the one review state that asks its author for work, and the one read of the review queue that finds it.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { inBuildReason, lookupHeldRows, unansweredRefusal, lookupOpenPrReviewHealth, OPEN_PR_LIMIT } from "../../row-claim/own-pr-health-rule.ts";
import type { ReviewedPull } from "./review-refusal.types.ts";
import { dependenciesOf, HELD_BODY, pullOf, fakeWorld, heldRow, REFUSED_HEAD, refusedPr, proposedRow } from "./own-pr-health-fixture.ts";

afterEach(() => forgetActivation());

/**
 * #989 IS NOT REVERSED HERE AND MUST NOT BE. One pull request AWAITING REVIEW plus one new row stays
 * legal -- the four `n open PR(s) and no row in build` cases far above are the positive control for that,
 * and they are untouched. The population this clause adds is narrower: a pull request whose reviewer has
 * ASKED FOR CHANGES is not waiting on anybody but its author, and nothing counted it.
 *
 * THE MEASUREMENT, 2026-09-23. #2107 carried a `not convinced` from 10:37:46Z with no author response at
 * all, and `worker-tooling` -- the session holding its row -- was free to claim a fresh one. It is the
 * session that built this clause, which is why the fixtures below are its own numbers rather than invented
 * ones.
 */
const VERDICT_HEAD = "dfe72936b50f0e6cb8a3d5f1a9c0e2b7d4f61a83";

test("#2126 (1): an open PR reading CHANGES_REQUESTED REFUSES a fresh claim, naming the pull request", () => {
  const reason = inBuildReason([proposedRow]);
  assert.ok(reason, "a reviewer has asked for changes and nobody has answered: that is work needing action");
  assert.match(reason as string, /#2107/, "the refusal names the PULL REQUEST, because that is where the "
    + "work is -- unlike a row in build, which has none to name");
  assert.match(reason as string, /#2083/, "and the row it belongs to, so the reader can find it either way");
  assert.match(reason as string, /CHANGES_REQUESTED/,
    "by GitHub's own field, so a reader can check the claim against `gh pr view --json reviewDecision`");
});

for (const decision of ["REVIEW_REQUIRED", "APPROVED", null]) {
  test(`#2126 (2): an open PR reading ${decision ?? "no decision at all"} is ALLOWED -- #989 preserved`, () => {
    assert.equal(inBuildReason([{ ...proposedRow,
      openPrReview: { ...refusedPr, reviewDecision: decision } }]), null,
    "as many pull requests in review as it takes, ONE row in build -- unchanged by this clause");
  });
}

test("#2126 (2): a row with no open pull request at all reads exactly as it did before this clause", () => {
  assert.equal(unansweredRefusal({ ...proposedRow, openPrNumber: undefined, openPrReview: undefined }), null);
  assert.equal(inBuildReason([{ ...proposedRow, openPrNumber: undefined, openPrReview: undefined }]), null,
    "its commits are proposed and no reviewer has refused them: #989 clears it, and still does");
});

/**
 * #2126 (3): THE CLAUSE THE OBVIOUS DISCRIMINATOR WOULD FAIL, and the reason `reviewDecision` is the one
 * used. The natural rule -- *"refuse while a not-convinced verdict stands AT THE CURRENT HEAD"* -- would
 * have caught NEITHER measured case, because the head moves off a verdict by itself within minutes.
 *
 * #2107's verdict landed 10:37:46Z on `dfe72936`. Every commit after it is an automated `Merge branch
 * 'main'` written by the freshness sweep, and there are ZERO author commits. The discriminator that would
 * be defeated is written out below rather than described, so this fixture can be SHOWN to defeat it --
 * a control I can point at, not one I believe in.
 */
const BOT_MERGES = ["787aecd4", "5a9981d0", "d45c1b00", "6541b1ee"].map((oid) => ({
  oid, message: "Merge branch 'main' into agent/state-reading-delivery-clock-2083" }));

/**
 * The rejected discriminator: a CHANGES_REQUESTED review posted at the pull request's current head.
 * @param pr the pull request's head and its reviews, as GitHub reports them
 * @param pr.headRefOid the commit the pull request is at
 * @param pr.reviews the reviews GitHub reports, each with its state and commit
 */
const refusesOnHeadIdentity = (pr: ReviewedPull) =>
  pr.reviews.some((r) => r.state === "CHANGES_REQUESTED" && r.commit.oid === pr.headRefOid);

test("#2126 (3): four bot merges and NO author commit do not clear the refusal", () => {
  assert.equal(BOT_MERGES.filter((c) => !c.message.startsWith("Merge branch 'main'")).length, 0,
    "the fixture's own claim: every commit after the verdict is an automated merge. Its positive control "
    + "is the head move it produces, asserted two lines down -- if this list ever holds an author commit "
    + "the case below stops being about a bot at all");
  assert.notEqual(BOT_MERGES.at(-1)?.oid, VERDICT_HEAD.slice(0, 8),
    "and they MOVED the head off the verdict, which is the whole mechanism");

  const reason = inBuildReason([proposedRow]);
  assert.ok(reason, "`dismiss_stale_reviews` is false, so `reviewDecision` outlives the head it was posted "
    + "on -- the refusal is still standing after all four merges");
  assert.match(reason as string, /BOT MERGE DOES NOT LIFT THIS/,
    "and the refusal says so, because a reader whose head has moved four times since the verdict will "
    + "otherwise reasonably believe it is stale and work around it");
});

test("#2126 (3): the REJECTED discriminator is measured against this fixture and finds nothing", () => {
  const asGitHubReportsIt = { headRefOid: REFUSED_HEAD,
    reviews: [{ state: "CHANGES_REQUESTED", commit: { oid: VERDICT_HEAD } }] };
  assert.equal(refusesOnHeadIdentity(asGitHubReportsIt), false,
    "a guard keyed on head identity is cleared automatically, by a bot, five minutes after the verdict");
  assert.equal(refusesOnHeadIdentity({ ...asGitHubReportsIt, headRefOid: VERDICT_HEAD }), true,
    "and it is a real discriminator rather than a function that never fires -- it refuses the same shape "
    + "before the sweep moves the head, which is precisely the window it is useless outside of");
  assert.ok(inBuildReason([proposedRow]), "`reviewDecision` reads the same fixture correctly");
});

/**
 * A world where `worker-tooling` holds row 2083 (the claim being 2126), whose pull request 2107 is `state` and is read as `reviewDecision`.
 * @param state the state of pull request 2107
 */
function reviewWorld(state: "OPEN" | "MERGED" | "CLOSED" = "OPEN") {
  const world = fakeWorld();
  heldRow({ world, session: "worker-tooling", number: 2083, over: { body: HELD_BODY } });
  pullOf(world, 2107, { state, closes: [2083], headRefOid: REFUSED_HEAD, reviewDecision: "CHANGES_REQUESTED" });
  return world;
}

test("#2126/#2316: with no pull request CHANGES_REQUESTED the review-health read is exactly ONE call", () => {
  const world = fakeWorld();
  for (const number of [2107, 2108, 2109]) pullOf(world, number, { headRefOid: REFUSED_HEAD, reviewDecision: number === 2109 ? "APPROVED" : null });
  const health = lookupOpenPrReviewHealth(dependenciesOf(world));
  assert.deepEqual(world.calls.map((call) => call.split(" ", 1)[0]), ["openPullReviewsOf"], "one read of the queue and no read of any commits");
  assert.equal(health?.length, 3);
});

test("#2316: `commits` is read PER PULL REQUEST, and only for a CHANGES_REQUESTED one", () => {
  const world = fakeWorld();
  pullOf(world, 2107, { headRefOid: REFUSED_HEAD, reviewDecision: "CHANGES_REQUESTED" });
  pullOf(world, 2108, { headRefOid: REFUSED_HEAD, reviewDecision: "APPROVED" });
  pullOf(world, 2109, { headRefOid: REFUSED_HEAD, reviewDecision: null });
  lookupOpenPrReviewHealth(dependenciesOf(world));
  assert.equal(world.calls.length, 2, "one list, one view");
  assert.deepEqual(world.calls.filter((call) => call.startsWith("commitsOfPull")), [`commitsOfPull ${world.repo}#2107`], "the refused pull request and no other");
});

/** The text GitHub returned for #2254's query, verbatim from the row's Open-check. */
const NODE_LIMIT = "GraphQL: By the time this query traverses to the authors connection, it is requesting up to "
  + "1,000,000 possible nodes which exceeds the maximum limit of 500,000.";

test("#2316: a read GitHub REFUSES is REPORTED with GitHub's reason, and a healthy read prints nothing", () => {
  const lines: string[] = [];
  const world = fakeWorld();
  const healthy = lookupOpenPrReviewHealth(dependenciesOf(world, (line) => { lines.push(line); }));
  assert.deepEqual(healthy, []);
  assert.equal(lines.length, 0, "a healthy read is silent");

  const refused = Object.assign(new Error("Command failed: gh pr list --json ..."), { stderr: `${NODE_LIMIT}\n` });
  world.failures.set("openPullReviewsOf", refused);
  const failed = lookupOpenPrReviewHealth(dependenciesOf(world, (line) => { lines.push(line); }));
  assert.equal(failed, null, "still `null`: an unanswerable read refuses nothing");
  assert.deepEqual(lines, [`B2 review-health read FAILED: ${NODE_LIMIT}; claims are not being checked for unanswered refusals`]);

  const viewFails = reviewWorld();
  viewFails.failures.set("commitsOfPull", new Error("gh: 502"));
  assert.equal(lookupOpenPrReviewHealth(dependenciesOf(viewFails, (line) => { lines.push(line); })), null);
  assert.match(lines[1], /^B2 review-health read FAILED: gh: 502; claims are not/);
});

test("#2316: through the claim path, the failure reaches the log and B2 still refuses nothing", () => {
  const lines: string[] = [];
  const world = reviewWorld();
  world.failures.set("openPullReviewsOf", new Error(NODE_LIMIT));
  const rows = lookupHeldRows("worker-tooling", 2126, dependenciesOf(world, (line) => { lines.push(line); }));
  assert.equal(rows?.[0].openPrReview, undefined);
  assert.equal(lines.length, 1, "the read failed once and said so once");
  assert.match(lines[0], /1,000,000 possible nodes/);
});

test("#2126: `gh pr list`'s own default of THIRTY is overridden, or the window would be invisible", () => {
  const world = fakeWorld();
  lookupOpenPrReviewHealth(dependenciesOf(world));
  assert.deepEqual(world.calls, [`openPullReviewsOf ${world.repo} limit ${OPEN_PR_LIMIT}`],
    "the bound SENT is the declared one -- a `pr list` with no `--limit` silently applies thirty");
});

test("#2126: a FAILED review-health read refuses nothing -- the clause fails to not refusing", () => {
  const world = reviewWorld();
  world.failures.set("openPullReviewsOf", new Error("gh: 502"));
  assert.equal(lookupOpenPrReviewHealth(dependenciesOf(world, () => {})), null);
  const rows = lookupHeldRows("worker-tooling", 2126, dependenciesOf(world, () => {}));
  assert.notEqual(rows, null, "the HELD reading answered, so the claim is not inconclusive overall");
  assert.equal(rows?.[0].openPrReview, undefined);
  assert.equal(inBuildReason(rows ?? []), null, "this clause can only ever CREATE a refusal, so an "
    + "unanswerable read must not manufacture one -- B2's existing teeth do not depend on this call");
});

test("#2126: no held row has an open pull request -- the review-health call is not made at all", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-tooling", number: 2083, over: { body: HELD_BODY } });
  const rows = lookupHeldRows("worker-tooling", 2126, dependenciesOf(world));
  assert.ok(inBuildReason(rows ?? []));
  assert.equal(world.calls.some((call) => call.startsWith("openPullReviewsOf")), false);
});

test("#2126: the open pull request's NUMBER is carried, and only while it is OPEN", () => {
  const open = lookupHeldRows("worker-tooling", 2126, dependenciesOf(reviewWorld("OPEN")));
  assert.equal(open?.[0].openPrNumber, 2107);
  assert.ok(inBuildReason(open ?? []), "#2126's own live shape, end to end through the lookup");

  const merged = lookupHeldRows("worker-tooling", 2126, dependenciesOf(reviewWorld("MERGED")));
  assert.equal(merged?.[0].openPrNumber, undefined,
    "a MERGED pull request is delivered, so its last verdict is nobody's outstanding work");
  assert.equal(inBuildReason(merged ?? []), null);
});
