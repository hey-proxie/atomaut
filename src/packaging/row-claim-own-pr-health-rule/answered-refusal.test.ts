// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * #2254: whether an author commit after the latest refusal answers it, and which commits do not count as an answer.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { inBuildReason, unansweredRefusal, lookupOpenPrReviewHealth, authorCommitsSinceRefusal } from "../../row-claim/own-pr-health-rule.ts";
import { depsOf, pullOf, fakeWorld, refusedPr, proposedRow, dispute } from "./own-pr-health-fixture.ts";

afterEach(() => forgetActivation());

/**
 * #2254: "NOBODY HAS ANSWERED" versus "ANSWERED, AWAITING A RE-READ". The RULING is to LIFT the cap when an
 * AUTHOR (non-merge) commit postdates the latest refusal -- see `unansweredRefusal` for why not a third,
 * still-capped state. Both fixtures below are MEASURED, and both go through `lookupOpenPrReviewHealth` so the
 * discriminator is exercised on the payload `gh pr list` really returns rather than on a hand-set count.
 *
 * THE TWO MUTATIONS THE ROW NAMES, each caught by a DIFFERENT test:
 *  - `authorCommitsSinceRefusal` always positive  -> "#2254 (2)" goes red (the #2107 sweep case is waved through);
 *  - `authorCommitsSinceRefusal` always zero      -> "#2254 (1)" goes red (the #2165 answer is still refused);
 *  - `isAnswererCommit` always true               -> "#2254 (6)" goes red (a bot's commit lifts B2).
 */
const refusedAt = "2026-09-23T21:25:38Z";
type Health = NonNullable<Parameters<typeof unansweredRefusal>[0]["openPrReview"]>;
/**
 * The list carries no `commits`, since GitHub refuses that query and `pr view` carries them, so the fixture strips them from the listed payload.
 * @param pr the pull request as `gh pr list` serves it, commits included
 */
const healthOf = (pr: Record<string, unknown>) => {
  const { commits, ...listed } = pr as { commits?: object[] } & Record<string, unknown>;
  const world = fakeWorld();
  pullOf(world, 2240, { headRefOid: "bfee37e369", reviewDecision: "CHANGES_REQUESTED" });
  world.rules.reviews.set(2240, { author: { login: "a11ign-ai-workers" },
    reviews: [{ state: "CHANGES_REQUESTED", submittedAt: refusedAt, commit: { oid: "16840d7f" },
      body: "**Review of #2240 at `16840d7f`, by reviewer-2: not convinced.**" }], ...(listed as object) });
  world.rules.commits.set(2240, (commits ?? []) as never);
  return lookupOpenPrReviewHealth(depsOf(world))?.[0] as Health;
};
/** The freshness sweep's merges carry the maintainer's login. */
const SWEEP = [{ login: "DanBeckDev" }];
/** A session's commit is authored by `web-flow` and the `claude` co-author, not by the pull request author's login. */
const SESSION = [{ login: "web-flow" }, { login: "claude" }];
const commit = (messageHeadline: string, committedDate: string, authors: { login: string }[] = SESSION) =>
  ({ messageHeadline, committedDate, authors });
const asRow = (review: Health) => ({ ...proposedRow, openPrNumber: 2240, openPrReview: review });

test("#2254 (1): #2165 -- an author commit AFTER the refusal lifts the cap, and no sentence says nobody answered", () => {
  const answered = healthOf({ commits: [
    commit("Merge branch 'main' into agent/x-2176", "2026-09-23T21:20:00Z", SWEEP),
    commit("Rework the assertion the reviewer named", "2026-09-23T21:29:43Z")] });
  assert.equal(answered.authorCommitsSinceReview, 1, "read from the payload, not supplied by the fixture");
  assert.equal(unansweredRefusal(asRow(answered)), null);
  assert.equal(inBuildReason([asRow(answered)]), null,
    "answered and waiting on a re-read is AWAITING REVIEW, which #989 makes legal beside one new row");
});

test("#2254 (2): #2107 -- four bot merges and ZERO author commits after the refusal are STILL refused", () => {
  const swept = healthOf({ commits: ["787aecd4", "5a9981d0", "d45c1b00", "6541b1ee"].map((oid, i) => commit(
    `Merge branch 'main' into agent/state-reading-delivery-clock-2083 (${oid})`, `2026-09-23T21:${30 + i}:00Z`, SWEEP)) });
  assert.equal(swept.authorCommitsSinceReview, 0, "the merges moved the head and answered nothing");
  assert.ok(inBuildReason([asRow(swept)]), "so the refusal stands");
  const mergedPr = healthOf({ commits: [commit("Merge pull request #2266 from a11ign/x", "2026-09-23T22:00:00Z"),
    commit("Merge remote-tracking branch 'origin/main'", "2026-09-23T22:01:00Z")] });
  assert.equal(mergedPr.authorCommitsSinceReview, 0, "every GitHub default merge headline is a merge");
});

test("#2254 (3): only commits AFTER THE LATEST refusal answer it, and a tie or an unreadable time does not", () => {
  const at = (headline: string, when: string | undefined) =>
    ({ messageHeadline: headline, committedDate: when, authors: SESSION });
  assert.equal(authorCommitsSinceRefusal({ commits: [at("fix", "2026-09-23T21:29:43Z")], reviews: [
    { state: "CHANGES_REQUESTED", submittedAt: "2026-09-23T21:25:38Z" },
    { state: "CHANGES_REQUESTED", submittedAt: "2026-09-23T21:40:00Z" }] }), 0,
  "a commit between two refusals answered the FIRST one; the latest is still standing");
  assert.equal(authorCommitsSinceRefusal({ commits: [at("fix", refusedAt)], reviews: [
    { state: "CHANGES_REQUESTED", submittedAt: refusedAt }] }), 0, "same second: not an answer");
  assert.equal(authorCommitsSinceRefusal({ commits: [at("fix", undefined), at("fix", "not a date")], reviews: [
    { state: "CHANGES_REQUESTED", submittedAt: refusedAt }] }), 0, "a commit that cannot be placed proves nothing");
  assert.equal(authorCommitsSinceRefusal({ commits: [at("fix", "2026-09-23T22:00:00Z")], reviews: [
    { state: "CHANGES_REQUESTED" }, { state: "APPROVED", submittedAt: refusedAt }] }), 0,
  "no refusal with a timestamp: nothing to be after, so the refusal is unchanged");
  assert.equal(authorCommitsSinceRefusal({}), 0, "a payload with no commits or reviews at all reads zero");
});

test("#2254 (4): the refusal that remains says what lifts it, and no longer offers a bare reply", () => {
  const reason = inBuildReason([proposedRow]) as string;
  assert.match(reason, /A commit YOU push after the verdict lifts this refusal/);
  assert.match(reason, /a reply with no commit does not/);
  assert.match(reason, /BOT MERGE DOES NOT LIFT THIS/, "the #2107 sentence is kept beside it");
});

test("#2254 (5): a dispute at the head is still the escape, whatever the commits say", () => {
  assert.equal(unansweredRefusal(asRow({ ...refusedPr, dispute, authorCommitsSinceReview: 0 })), null);
});

test("#2254 (6): a NON-AUTHOR commit after the refusal answers nothing -- a formatter bot, a maintainer", () => {
  const later = "2026-09-23T22:00:00Z";
  const bot = healthOf({ commits: [commit("Automated formatting", later, [{ login: "github-actions[bot]" }])] });
  assert.equal(bot.authorCommitsSinceReview, 0, "a bot's ordinary commit is not the author answering");
  assert.ok(inBuildReason([asRow(bot)]), "so the refusal stands");
  const maintainer = healthOf({ commits: [commit("Tidy the docs", later, [{ login: "DanBeckDev" }])] });
  assert.equal(maintainer.authorCommitsSinceReview, 0, "nor is somebody else's push");
  const unattributed = healthOf({ commits: [{ messageHeadline: "fix", committedDate: later }] });
  assert.equal(unattributed.authorCommitsSinceReview, 0, "a commit with no readable authors proves nothing");
});

test("#2254 (7): the PR author's OWN login counts -- a human author, or a session committing as itself", () => {
  const own = healthOf({ commits: [commit("Rework it", "2026-09-23T22:00:00Z", [{ login: "a11ign-ai-workers" }])] });
  assert.equal(own.authorCommitsSinceReview, 1);
  assert.equal(unansweredRefusal(asRow(own)), null);
  const noPrAuthor = healthOf({ author: undefined,
    commits: [commit("Rework it", "2026-09-23T22:00:00Z", [{ login: "a11ign-ai-workers" }])] });
  assert.equal(noPrAuthor.authorCommitsSinceReview, 0, "no PR author to match: `undefined` must not equal `undefined`");
});
