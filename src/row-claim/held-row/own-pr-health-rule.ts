/**
 * Nothing here spawns `git`, on purpose: every lookup goes through `gh`, which needs no `sandboxGitEnvironment()` scrub, and `git-spawn-classification.test.ts` discovers only files that spawn `git`, so a `git` call added here would go unchecked.
 */

import { todayIso, waitingOn } from "../../holds/waiting-condition.ts";
import { REPO } from "../../project/project-identity.ts";
import { deliversRemedy, unansweredRefusalCaveats, unansweredRefusalStatement, waitingRemedy } from "./held-row-remedies.ts";
import type { InBuildOptions } from "./own-pr-health-rule.types.ts";
import { isInBuild } from "./own-pr-health-rule/in-build.ts";
import type { RowFacts } from "./own-pr-health-rule/in-build.types.ts";
import type { PrReviewHealth } from "./own-pr-health-rule/review-health.types.ts";
import { CHANGES_REQUESTED } from "./review-dispute-reading.ts";

export { authorCommitsSinceRefusal } from "./refusal-answer-reading.ts";
export { disputeAtHead } from "./review-dispute-reading.ts";

/**
 * The verdict, pure: `null` when nothing blocks, including when the lookup could not ask, which its caller reports separately.
 * The refusal names the row, not a pull request, because the row is what is in build, and it names both ways out, since a refusal a reader cannot follow is a common failure. A parent whose sub-rows were filed without `--parent` reads as in build, because the sub-issue link exists only where `row-file --parent` made it, and a test pins that as a known limitation.
 * The unanswered-refusal clause is checked second on purpose: a population that has always been refused must keep the refusal it has always been given, word for word.
 * The sub-issue remedy uses `-F`, not `-f`, because `-f` sends a string and the endpoint requires an integer. A named remedy that fails is worse than none, because the reader debugs the remedy instead of doing the work.
 *
 * @param rows every other row this session holds
 * @param options the clock and the tracker's repository
 * @param options.nowMs the caller's clock, in milliseconds since the epoch, injected so a test can move time
 * @param options.repo the tracker's repository, named in the sub-issue remedy, which must run as printed
 */
export function inBuildReason(rows: readonly RowFacts[], { nowMs = Date.now(), repo: repository = REPO }: InBuildOptions = {}): string | null {
  const inBuild = rows.find((row) => isInBuildAndNotWaiting(row, nowMs));
  if (!inBuild) return unansweredRefusalReason(rows);
  return `#${inBuild.number} is IN BUILD: you hold it, no PR that is open or merged closes it, and its `
    + "Region declares files somebody still owes a commit for. Finish it, or `decline` it, before claiming "
    + "another (this is B2: one ROW in build per session -- an open PR no longer blocks a claim).\n"
    + `  If #${inBuild.number} is a PARENT whose sub-rows were filed without \`--parent\`, link one with \``
    + `gh api repos/${repository}/issues/${inBuild.number}/sub_issues -F sub_issue_id=<id>\` and this refusal lifts.`
    + deliversRemedy(inBuild.number)
    + waitingRemedy(inBuild.number);
}

/**
 * Whether the row is in build and has no waiting condition the gate reads. `waitingOn` is called rather than restated, because it keeps the other tests of this rule: a `CHANGES_REQUESTED` produces no waiting condition, so the unanswered-refusal clause still sees it, while a future `Not-before:`, an open `blockedBy` and an owed `answer:<session>` each produce one.
 * It fails closed, because a parse that cannot answer must not hand out a second row: `waitingOn` reads `null` for a body it could not parse, for a list the lookup did not carry, and for a passed `Not-before:`, and each of those leaves the row in build.
 * An `answer:<session>` naming the claiming session is read as a wait like any other, because `waitingOn` reads it so; keying it on the claimant would be a separate change.
 *
 * @param row the row's facts
 * @param nowMs the clock the waiting condition is judged against, in milliseconds since the epoch
 */
function isInBuildAndNotWaiting(row: RowFacts, nowMs: number): boolean {
  return isInBuild(row) && waitingOn(row, todayIso(new Date(nowMs)), nowMs) === null;
}

/**
 * The refusal for the first row that has an unanswered refusal, or `null`. It names the pull request, because the reader has to be able to open it. It also names what does not lift it, since a reader whose head has moved since the verdict will reasonably believe the refusal is stale, and it names the escape, so a disputed pull request is not read as a refusal with a broken remedy.
 *
 * @param rows the held rows, with their facts
 */
function unansweredRefusalReason(rows: readonly RowFacts[]): string | null {
  const row = rows.find((candidate) => unansweredRefusal(candidate) !== null);
  const review = row ? unansweredRefusal(row) : null;
  if (!row || !review) return null;
  const numbers = { rowNumber: row.number, reviewNumber: review.number };
  return unansweredRefusalStatement(numbers) + unansweredRefusalCaveats(numbers);
}

/**
 * A pull request whose reviewer has asked for changes is waiting on its author rather than on a reviewer, so it is work for this session; one awaiting review is not, and one new row may sit beside it.
 * The discriminator is `reviewDecision` rather than the head, because a bot's automatic merge moves the head with zero author commits, so a head-keyed guard would be cleared by a bot minutes after the refusal. `reviewDecision` still reads `CHANGES_REQUESTED` after those merges, because `dismiss_stale_reviews` is false, so a refusal outlives the head it was posted on.
 * Contradictory verdicts at one head are not refused, because a guard with no exit for a dispute converts a review disagreement into a stalled engineer.
 * An author's commit (not a merge) after the latest refusal lifts the refusal, because the author has done what the refusal asks. A capped "answered" state would bind the session until a reviewer acted, which is the stall this clause exists to avoid. A trivial commit buys a second row in flight but no merge, since `main` still requires an approving review, and a reviewer who re-refuses restores the cap.
 *
 * @param row the held row, with its facts
 */
export function unansweredRefusal(row: RowFacts): PrReviewHealth | null {
  const review = row.openPrReview;
  if (!review || review.reviewDecision !== CHANGES_REQUESTED) return null;
  return (review.dispute || (review.authorCommitsSinceReview ?? 0) > 0) ? null : review;
}
