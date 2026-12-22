/**
 * Split out of `src/row-claim/own-pr-health-rule.ts` so every part stays within 500 lines (max-lines burndown, module 30 declarations).,Moved: APPROVED, CHANGES_REQUESTED, DELIVERS_LINE, DeliveringPr, Disputed, HEAD_DISPLAY_CHARS, MERGE_HEADLINE, OPEN_PR_LIMIT, PrCommit, PrReviewHealth, ReviewDispute, ReviewSide, RowFacts, SESSION_CO_AUTHOR_LOGIN, deliversRemedy, disputeAtHead, disputeComment, inBuildAndNotWaiting, inBuildReason, isInBuild, lookupClosingPrHealth, lookupOtherHeldIssues, lookupRowShape, oldestFirst, openPrNumberOf, proposedByDeclaredDelivery, reasonOf, unansweredRefusal, unansweredRefusalReason, waitingRemedy. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "../project-identity.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { readClaimedRows } from "../ticket-port/rows-by-label.ts";
import { declaredRegionFiles } from "../region-paths.ts";
import { headMatches, reviewVerdict } from "../review-verdict.ts";
import { ANSWER_PREFIX, todayIso, waitingOn } from "../waiting-condition.ts";
import { SESSION_PREFIX } from "../project-vocabulary.ts";

/**
 * A pull request that DECLARED it delivers this row without closing it, and whether it actually proposes
 * one of the row's own Region paths. Both halves are facts on the row, not steps in a lookup, so the
 * predicate below can be driven without a network at all.
 */
type DeliveringPr = { state: "OPEN" | "MERGED" | "CLOSED", proposesRegionPath: boolean };

/**
 * #2126: ONE SIDE OF A REVIEW AT ONE HEAD -- the GitHub review state, and the org session the verdict's
 * own opener line names. `by` is `null` when the opener named nobody, never defaulted to a name.
 */
type ReviewSide = { state: string, by: string | null };

/**
 * #2126: CONTRADICTORY VERDICTS AT ONE HEAD, which is the escape rather than a refusal.
 */
type ReviewDispute = { head: string, approved: ReviewSide, refused: ReviewSide };

/**
 * #2126: ONE OPEN PULL REQUEST'S REVIEW HEALTH. `reviewDecision` is GitHub's own field, which outlives the
 * head it was posted on; `dispute` is `null` unless two DIFFERENT named reviewers disagree at that head.
 * #2254: `authorCommitsSinceReview` counts the NON-MERGE commits AUTHORED BY THE ANSWERER (the pull
 * request's author, or a session's `claude` co-author) committed after the latest refusal, which is what
 * tells "nobody has answered" from "answered, waiting on a re-read". Absent reads as zero.
 */
export type PrReviewHealth = { number: number, head: string, reviewDecision: string | null,
  dispute: ReviewDispute | null, authorCommitsSinceReview?: number };

export type RowFacts = { number: number, declaresPaths: boolean, subIssues: number,
  closingPr: { state: "OPEN" | "MERGED" | "CLOSED" } | undefined,
  deliveringPr?: DeliveringPr, openPrNumber?: number,
  openPrReview?: PrReviewHealth,
  body?: string, labels?: ({ name?: string } | string)[],
  blockedBy?: { nodes?: { number?: number, state?: string }[] } };

/**
 * THE VERDICT, PURE. `null` when nothing blocks -- including when the lookup could not ask, which its own
 * caller reports separately; this function only ever sees rows it was given.
 *
 * THE REFUSAL NAMES THE ROW, NOT A PR, because the row is what is in build -- and it names BOTH ways out,
 * since a refusal a reader cannot follow is the shape this repo has paid for most often. It also names the
 * one thing that can make a parent look like a build: the sub-issue link exists only where the sub-row was
 * filed with `row-file --parent`, so a parent whose children were filed without it reads as in build.
 * `row-claim-own-pr-health-rule.test.ts` pins that as a known limitation rather than describing it.
 *
 * @param rows every OTHER row this session holds
 * @param [nowMs] the caller's clock, injected the way `waitingOn` injects one -- a test moves time
 *   without a global stub, and a `Not-before:` timestamp is only in the future relative to SOME clock
 * @param [where] the TRACKER the rows are in -- it is named in the sub-issue remedy, which must run as printed
 * @param where.repo the tracker's repository, named in the sub-issue remedy
 */
export function inBuildReason(rows: readonly RowFacts[], nowMs: number = Date.now(), { repo = REPO }: { repo?: string; } = {}): string | null {
  const inBuild = rows.find((row) => inBuildAndNotWaiting(row, nowMs));
  // #2126: the SECOND thing B2 caps, and it is checked SECOND on purpose -- a population that has always
  // been refused must keep the refusal it has always been given, word for word, so nothing about the new
  // clause can move an existing verdict or an existing message.
  if (!inBuild) return unansweredRefusalReason(rows);
  return `#${inBuild.number} is IN BUILD: you hold it, no PR that is open or merged closes it, and its `
    + "Region declares files somebody still owes a commit for. Finish it, or `decline` it, before claiming "
    + "another (this is B2: one ROW in build per session -- an open PR no longer blocks a claim).\n"
    + `  If #${inBuild.number} is a PARENT whose sub-rows were filed without \`--parent\`, link one with \``
    // #1161: `-F`, NOT `-f`. `gh api -f` sends every value as a STRING and the sub-issues endpoint requires
    // an integer, so this line returned `Invalid property /sub_issue_id: "5434613075" is not of type
    // integer. (HTTP 422)` every time it was followed exactly. `-F` sends it typed and it works.
    //
    // The rule this broke is the one that makes a named remedy worth printing at all: FOLLOW THE REFUSAL
    // EXACTLY AND YOU MUST PASS. A refusal naming a remedy that fails is worse than one naming none, because
    // the reader now debugs the remedy instead of doing the work -- and may conclude the sub-issue route
    // does not exist and `decline` a row they should have linked.
    //
    // Found by worker-capture following it, which is the only way it could have been found: the message is
    // correct, the diagnosis is correct, and THE ONE PART THAT IS EXECUTABLE IS THE PART NOBODY EXECUTED.
    + `gh api repos/${repo}/issues/${inBuild.number}/sub_issues -F sub_issue_id=<id>\` and this refusal lifts.`
    + deliversRemedy(inBuild.number)
    + waitingRemedy(inBuild.number);
}

/**
 * #2241: A ROW THE GATE HAS SHELVED IS NOT ONE ITS HOLDER CAN BUILD, and B2 must not read it as one. The
 * gate (`waitingOn`) and this rule read the SAME row and disagreed: `Not-before: 2026-09-24T01:30:00Z` on
 * #1926 said "nothing is owed here until 01:30Z" while B2 said "you owe a commit for it", and the claim
 * won -- a fourteen-hour machine run cost two claims and left two offline rows with no engineer.
 *
 * THE DISCRIMINATOR IS `waitingOn`, CALLED, NOT RESTATED, and it is what keeps B2's other teeth: a
 * `CHANGES_REQUESTED` produces NO waiting condition, so the clause below still sees it. A future
 * `Not-before:`, an open `blockedBy` and an owed `answer:<session>` each produce one.
 *
 * IT FAILS CLOSED, which is the opposite of #2226's eligibility read and for the opposite reason: there, a
 * lookup that cannot ask must not withhold a row from the queue; here, a parse that cannot answer must not
 * hand out a SECOND row. `waitingOn` reads `null` for a body it could not parse (a malformed timestamp
 * fails open on purpose -- the row stays visible), for a `blockedBy` or `labels` list the lookup did not
 * carry, and for a `Not-before:` that has PASSED; every one leaves the row in build.
 *
 * WHAT THIS CANNOT SEE: an `answer:<session>` naming the CLAIMING session itself is work that session can
 * do today, exactly as a `CHANGES_REQUESTED` is, and this reads it as a wait like any other because
 * `waitingOn` does. The row names `answer:` among its three conditions, so that is the ruling taken; a
 * refinement that keys it on the claimant is a separate row.
 */
function inBuildAndNotWaiting(row: RowFacts, nowMs: number): boolean {
  return isInBuild(row) && waitingOn(row, todayIso(new Date(nowMs)), nowMs) === null;
}

/**
 * Is this row IN BUILD -- does somebody still owe a commit for it? See the file header for each clause and
 * what it is read from.
 */
export function isInBuild(row: RowFacts): boolean {
  if (row.closingPr && row.closingPr.state !== "CLOSED") return false; // proposed, or delivered
  if (proposedByDeclaredDelivery(row.deliveringPr)) return false;      // #2026: proposed under `Delivers:`
  if (!row.declaresPaths) return false;                                // its deliverable is not a commit
  return !(row.subIssues > 0);                                         // a parent: its sub-rows owe them
}

/**
 * #2026: DOES A DECLARED DELIVERY ACTUALLY PROPOSE THIS ROW'S COMMITS? Both halves, and neither alone:
 * a CLOSED-unmerged pull request proposes nothing (the same reading `closingPr` takes one line above),
 * and a declaration that changes no path the Region declares is an author's claim rather than a proposal.
 * #2026's own bar: a remedy must not let a row be cleared by a pull request that never proposed its
 * commits.
 */
function proposedByDeclaredDelivery(delivering: DeliveringPr | undefined): boolean {
  if (delivering === undefined) return false;
  return delivering.state !== "CLOSED" && delivering.proposesRegionPath;
}

/**
 * #2026: THE THIRD WAY OUT, AND IT IS THE ONE THE OTHER TWO DO NOT FIT. "Finish it" is exactly what is
 * happening when a row's commits are already proposed and its done-when needs a host install afterwards,
 * and `decline` would orphan a green reviewed pull request. Printed only as part of the refusal, because
 * a reader who is not being refused has no use for it.
 *
 * BOTH CONDITIONS ARE NAMED, not just the line to add: this rule honours the declaration only from a pull
 * request that also changes a path the row's Region declares, and a remedy whose second half is a secret
 * is the #1161 shape again -- the reader follows it exactly, is refused anyway, and debugs the remedy
 * instead of doing the work.
 */
function deliversRemedy(issueNumber: number): string {
  return `\n  If a pull request ALREADY PROPOSES #${issueNumber}'s commits but must not auto-close it -- a `
    + "row whose done-when needs a host install, a deploy or a measurement after the run, so its body "
    + `correctly says \`Closes: none\` -- add a line reading \`Delivers: #${issueNumber}\` to THAT pull `
    + "request's body and this refusal lifts. It is honoured only while that pull request is open or "
    + `merged AND changes at least one path #${issueNumber}'s own \`## Region\` declares, so it states a `
    + "delivery rather than claiming one.";
}

/**
 * #2241: THE FOURTH WAY OUT, AND IT NAMES THE CLAUSE THAT FIRED. The refusal above fires because the row
 * reads as owing a commit AND as waiting on nothing -- the second half is new, so it is said, or a reader
 * whose row IS waiting on a machine run cannot tell which fact the guard got wrong. It names all three
 * conditions `waitingOn` reads, and that a PASSED `Not-before:` is no longer one, because a remedy whose
 * fine print is a secret is the #1161 shape again.
 */
function waitingRemedy(issueNumber: number): string {
  return `\n  If #${issueNumber} is genuinely WAITING on something no commit of yours can hasten -- a machine run, `
    + "a date, another row, an answer -- declare it and this refusal lifts: a `Not-before: YYYY-MM-DDTHH:MM:SSZ` "
    + "line still in the future, `gh issue edit " + issueNumber + " --add-blocked-by <row>` on an OPEN row, or an "
    + `\`${ANSWER_PREFIX}<session>\` label. It reads no such condition on #` + issueNumber + " now (a `Not-before:` that "
    + "has passed, or one that is malformed, is not one), so the row counts as work you can do today.";
}

/** GitHub's two DECIDING review states. `COMMENTED`, `DISMISSED` and `PENDING` decide nothing, and the
 * split below drops them by naming these two rather than by excluding those three -- an allowlist, so a
 * review state GitHub adds tomorrow is not read as a side of a disagreement.
 *
 * A SET OF THESE TWO, FILTERED BEFORE THE SPLIT, WAS DEAD CODE AND IS GONE: it admitted exactly what the
 * split then re-selected, so mutating `COMMENTED` INTO it changed no behaviour and no test could see the
 * difference. Found by running that mutation rather than by reading the code. */
const APPROVED = "APPROVED";

export const CHANGES_REQUESTED = "CHANGES_REQUESTED";

/** A commit the sweep or a `git pull` writes rather than an author: GitHub's own default merge headlines. */
export const MERGE_HEADLINE = /^Merge (?:branch|pull request|remote-tracking branch)\b/;

/**
 * The co-author a SESSION's commit carries: the org's attribution rule ends every commit message with a
 * `Co-Authored-By: Claude ... <noreply@anthropic.com>` trailer, which GitHub resolves to the login `claude`.
 * It is a second identity because an agent's commit is NOT attributed to the pull request's author login:
 * measured on #2240 (answer `c0c0e6df` authored by `web-flow` + `claude`, PR author `a11ign-ai-workers`) and
 * on #2288 itself (`github-actions[bot]` + `claude`). Matching the PR author's login alone would refuse the
 * very #2165 answer this row exists to recognise.
 */
export const SESSION_CO_AUTHOR_LOGIN = "claude";

export type PrCommit = { messageHeadline?: string, committedDate?: string, authors?: { login?: string }[] };

/**
 * #2126: THE REFUSAL, WHICH NAMES THE PULL REQUEST -- because unlike a row in build, a pull request is
 * exactly where the work is, and the reader has to be able to open it.
 *
 * IT ALSO NAMES WHAT DOES NOT LIFT IT. A reader whose head has moved four times since the verdict will
 * reasonably believe the refusal is stale; saying so here is the difference between a rule that is
 * followed and one that is worked around. And it names the escape, so a genuinely disputed pull request
 * is not read as this refusal with a broken remedy -- the #1161 shape this file has paid for once.
 */
function unansweredRefusalReason(rows: readonly RowFacts[]): string | null {
  const row = rows.find((candidate) => unansweredRefusal(candidate) !== null);
  const review = row ? unansweredRefusal(row) : null;
  if (!row || !review) return null;
  return `#${row.number}'s pull request #${review.number} carries an UNANSWERED REFUSAL: its `
    + `\`reviewDecision\` reads ${CHANGES_REQUESTED}, so a reviewer has asked for changes and nobody has `
    + "answered. That is work needing YOUR action rather than a row waiting on a reviewer, and B2 caps work "
    + "needing action -- not open pull requests (#2126). #989 is unchanged: one pull request AWAITING "
    + `REVIEW plus one new row is still legal.\n  Answer #${review.number} -- push a commit of your own, and `
    + "have the verdict re-read -- before claiming another row. A commit YOU push after the verdict lifts "
    + "this refusal at once (#2254: answered and waiting on a re-read is awaiting review, which is legal); "
    + "a reply with no commit does not.\n"
    + "  A BOT MERGE DOES NOT LIFT THIS, and a guard keyed on the head would have been decorative: "
    + "`dismiss_stale_reviews` is false, so `reviewDecision` outlives every automatic `Merge branch "
    + "'main'` the freshness sweep makes. Measured on #2107, whose 10:37:46Z refusal at `dfe72936` survived "
    + "four such commits and the head move to `6541b1ee` with ZERO author commits.\n"
    + `  If two reviewers DISAGREE at #${review.number}'s current head this refusal does not apply at all: `
    + `the claim proceeds and #${row.number} is labelled \`${ANSWER_PREFIX}ceo\` instead, because a guard `
    + "with no exit for a dispute converts a review disagreement into a stalled engineer.";
}

/**
 * #2126: THE PULL REQUEST OF THIS ROW'S THAT IS WAITING ON ITS AUTHOR RATHER THAN ON A REVIEWER, or `null`.
 *
 * Three conditions and each is load-bearing. The pull request must be OPEN (`openPrNumber` is only ever set
 * for an open one -- a merged or abandoned pull request is nobody's outstanding work); `reviewDecision` must
 * read `CHANGES_REQUESTED` (GitHub's own field, not a comment scan, and the one thing a bot merge cannot
 * clear); and the reviewers must NOT be in dispute at the current head, which is the escape `ceo`'s ruling
 * made non-optional rather than a hole to be closed later.
 *
 * #2254 -- THE FOURTH CONDITION, AND THE RULING IS TO LIFT THE CAP: an AUTHOR commit (not a merge) after the
 * latest refusal means the author has done the one thing the refusal asks, so the pull request is now
 * AWAITING REVIEW, which #989 says one new row may sit beside. `reviewDecision` cannot see it -- it keeps
 * reading `CHANGES_REQUESTED` until a new review lands -- so the guard was telling an author who HAD answered
 * that nobody had (#2165: #2240 answered at `c0c0e6df`, ready row #2176 unclaimed for the turn).
 *
 * WHY LIFT RATHER THAN ADD A THIRD, STILL-CAPPED STATE: a capped "answered" state would bind the session
 * until a reviewer acted, which is the stall this row measured, only with a truer sentence. And the
 * objection -- a trivial commit clears the cap without answering anything -- is real but cheap: this guard
 * meters WHICH ROW A SESSION MAY CLAIM, while `main` still requires an approving review, so a trivial commit
 * buys a second row in flight and no merge. It also corrects itself: a reviewer who re-refuses posts a
 * verdict AFTER that commit, and the count is taken from the latest refusal, so the cap returns.
 */
export function unansweredRefusal(row: RowFacts): PrReviewHealth | null {
  const review = row.openPrReview;
  if (!review) return null;
  if (review.reviewDecision !== CHANGES_REQUESTED) return null;
  if (review.dispute) return null;
  if ((review.authorCommitsSinceReview ?? 0) > 0) return null;
  return review;
}

/**
 * #2126: HOW MANY OPEN PULL REQUESTS ONE REVIEW-HEALTH READ TAKES. `gh pr list` defaults to THIRTY, which
 * is a window nobody can see -- a session's own pull request falling past it would read as "no refusal" and
 * the clause would go quiet exactly when the queue is busiest.
 *
 * THE READINGS ARE READINGS, AND `reviewer` was right to say so at `00d34048`: 7 open at 2026-09-23T12:20Z
 * when this was written, 16 when the review ran, 10 at 2026-09-23T14:15Z. It is a queue and it moves; what
 * does not move is that 200 is orders past anything this repository has carried, and that `row-claim`
 * already reads every open pull request once for B4's file overlap, so this read costs no extra call.
 */
export const OPEN_PR_LIMIT = 200;

/**
 * #2126: HOW MUCH OF A SHA A MESSAGE PRINTS. Eight, because that is what this repository's review
 * convention writes (`.agent-org/roles/reviewer.md`: a verdict matching ``at `<head8>` ``), so a
 * reader can match the refusal against the verdict without re-deriving anything.
 */
export const HEAD_DISPLAY_CHARS = 8;

/** A `Delivers:` line of its own, the way `Acceptance:` and `Closes:` are lines of their own. */
export const DELIVERS_LINE = /^[ \t]*(?:\*\*)?Delivers:(?:\*\*)?[ \t]*(.*)$/gim;

/**
 * Every OTHER issue `mySession` currently holds (`in-progress` + `session:<name>`), excluding the row
 * being claimed right now -- `null` on a failed lookup, never `[]`, the same convention every lookup in
 * this fleet uses: a network failure must never read as "holds nothing".
 *
 *
 *
 * @param mySession the session whose held rows are looked up
 * @param excludeIssueNumber the row being claimed right now -- never checked against itself
 * @param [deps] the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo `repo` is the tracker whose rows are read
 */
export function lookupOtherHeldIssues(mySession: string, excludeIssueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): number[] | null {
  return lookup(() => {
    // #5039: WITHOUT SEARCH -- the claimed rows are the one list the claim already reads (the identical argv, so `plugins/github/wrapper/gh` answers it from disk),
    // and the session's own are told apart by their `session:` label here rather than by a second search.
    const mine = `${SESSION_PREFIX}${mySession}`;
    return readClaimedRows({ run, repo })
      .filter((row) => row.labels.some((label) => label.name === mine))
      .map((row) => row.number).filter((n) => n !== excludeIssueNumber);
  });
}

/**
 * #2126: CONTRADICTORY VERDICTS AT THE PULL REQUEST'S CURRENT HEAD, or `null`.
 *
 * READ FROM `reviews` AND NOT `latestReviews`, and from the review BODY and not `author.login`. Measured on
 * #2105's five reviews: every one is authored by `a11ign-bot`, because `reviewer` and `reviewer-2` are org
 * sessions sharing one GitHub identity. GitHub therefore sees ONE reviewer, keeps only that account's most
 * recent review in `latestReviews`, and a detector keyed on the login would find no dispute at all -- the
 * same way the head-identity discriminator is defeated by a bot. The name lives in the verdict's own
 * `, by <name>:` opener, which `reviewVerdict` already parses.
 *
 * AN UNATTRIBUTED PAIR IS NOT A DISPUTE, deliberately. Two opposing verdicts at one head with no name on
 * either cannot be told from ONE reviewer reversing themselves -- and a reversal is an ordinary unanswered
 * refusal, whose latest word GitHub has already folded into `reviewDecision`. Reading it as a dispute would
 * let any reviewer who changed their mind at the same head wave the guard through.
 *
 * AND A NAME'S SUPERSEDED VERDICT IS NOT A SIDE OF ONE EITHER -- `reviewer`'s blocker at `00d34048`, and
 * the one case the reversal test above could not see. That test has only ONE reviewer, so a reversal
 * leaves nothing to pair with; put a SECOND reviewer in the same head and the two rules collide.
 * `reviewer-2` APPROVED, then `reviewer-2` CHANGES_REQUESTED, then `reviewer` CHANGES_REQUESTED: both
 * reviewers now refuse and `reviewDecision` reads `CHANGES_REQUESTED`, but the dead `reviewer-2` approval
 * still paired with `reviewer`'s refusal, so the claim was WAVED THROUGH and escalated to `ceo` as a
 * disagreement that had already resolved itself. The direction of that error is the bad one: a guard whose
 * whole job is to refuse work needing action, declining to refuse, and sending `ceo` a dispute to rule on
 * that nobody is having. So each name is reduced to its LATEST verdict before the pairing.
 *
 * ORDER COMES FROM `submittedAt`, WITH THE ARRAY AS THE FALLBACK. `gh pr list --json reviews` returns the
 * whole review object, `submittedAt` included, oldest first -- but "latest" is a claim about time and
 * reading it off array position alone would be a silent dependence on an ordering nothing in this file
 * asserts. When every review at the head carries a stamp they are sorted by it; when any does not, the
 * caller's order stands, which is what a hand-built fixture supplies.
 *
 * A `COMMENTED` OR `DISMISSED` REVIEW SUPERSEDES NOTHING, because only verdicts are collapsed. GitHub
 * does not let running commentary clear an approval out of `reviewDecision` and neither does this: an
 * `APPROVED` followed by that same name's `COMMENTED` is still an approval, and still a live side.
 */
export function disputeAtHead(pr: {
        headRefOid?: string;
        reviews?: {
            state?: string; body?: string; submittedAt?: string;
            commit?: { oid?: string; };
        }[];
    }): ReviewDispute | null {
  const head = pr.headRefOid ?? "";
  const named = oldestFirst((pr.reviews ?? [])
    .filter((review) => headMatches(review.commit?.oid ?? null, head)))
    .map((review) => ({ state: (review.state as string),
      by: reviewVerdict(review.body ?? "").author }))
    // AN UNNAMED SIDE IS DROPPED BEFORE THE PAIRING, not compared as `null`: one named verdict against one
    // unattributed one would otherwise pair (`"reviewer" !== null`) and read as two reviewers, when it may
    // be the same one writing twice. Dropping it here is what makes the pairing below a claim about two
    // KNOWN and DIFFERENT names.
    .filter((side) => side.by !== null)
    .filter((side) => side.state === APPROVED || side.state === CHANGES_REQUESTED);
  // ONE VERDICT PER NAME, THE LATEST. A `Map` keyed on the name overwrites in place, so the last verdict
  // each reviewer left at this head is the only one that can be a side below.
  const current = [...new Map(named.map((side) => [side.by, side])).values()];
  const approvals = current.filter((side) => side.state === APPROVED);
  const refusals = current.filter((side) => side.state === CHANGES_REQUESTED);
  const pairs = approvals.flatMap((approved) => refusals
    .filter((refused) => refused.by !== approved.by)
    .map((refused) => ({ approved, refused })));
  return pairs.length === 0 ? null : { head, ...pairs[0] };
}

/**
 * Reviews oldest first: by `submittedAt` when every one carries it, otherwise exactly as given.
 *
 * The fallback is not a shrug. A fixture that omits the stamp is asserting an ORDER rather than a time,
 * and re-sorting it by an absent field would silently reorder it; a live payload always has the field.
 */
function oldestFirst<T extends { submittedAt?: string }>(reviews: T[]): T[] {
  if (!reviews.every((review) => typeof review.submittedAt === "string" && review.submittedAt !== "")) {
    return reviews;
  }
  return [...reviews].sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
}

/**
 * WHAT GITHUB SAID, rather than what `execFileSync` wrapped it in. A refused query's reason is on the
 * error's `stderr`; `message` is `Command failed: gh ...`, which would have hidden the node limit again.
 */
export function reasonOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown })?.stderr;
  const text = String(stderr ?? "").trim() || (error instanceof Error ? error.message : String(error));
  return text.replace(/\s+/g, " ");
}

/** A held row whose pull request carries opposite verdicts at one head. */
export type Disputed = { row: RowFacts; review: NonNullable<RowFacts["openPrReview"]>; dispute: NonNullable<NonNullable<RowFacts["openPrReview"]>["dispute"]> };

/**
 * #2126: THE DISPUTE, WRITTEN WHERE `ceo` READS IT. Names both verdicts, the head they share, and the
 * ruling's own sentence -- because the next reader's first question is whether the guard is broken, and the
 * answer is that it is doing exactly what it was told to do.
 */
export function disputeComment(issueNumber: number, review: PrReviewHealth, dispute: ReviewDispute): string {
  return `**Two reviewers reached OPPOSITE verdicts on #${review.number} at the same head \``
    + `${dispute.head.slice(0, HEAD_DISPLAY_CHARS)}\`.** \`${dispute.approved.by}\` approved it; \`${dispute.refused.by}\` `
    + `asked for changes.\n\nB2's review-health clause (#2126) therefore did NOT refuse this session a fresh `
    + `claim, and #${issueNumber} carries \`${ANSWER_PREFIX}ceo\` instead: the guard cannot tell which `
    + "verdict stands and the ruling is explicit that it must not try -- *\"a guard with no exit for a "
    + "dispute converts a review disagreement into a stalled engineer, which is worse than what this row "
    + "fixes.\"*\n\n`ceo` rules which verdict stands; **removing this label is the act of answering**.\n\n"
    + "*Written by `row-claim`, not by hand.*";
}

/**
 * What a row declares and whether anyone owes a commit for it -- the two readings the header names, each a
 * property of the tracker rather than a label. `null` on a failed lookup, never a guess.
 *
 * #2026: it also returns the declared paths THEMSELVES, not only whether there are any -- the delivery
 * clause has to ask whether a pull request changes one of them, and re-parsing the body a second time is
 * how two readings of one Region drift apart (`row-reachability.ts` records that exact history).
 *
 *
 * @param issueNumber the row's issue number
 * @param [deps] the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo `repo` is the tracker the row lives in
 */
export function lookupRowShape(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): {
    declaresPaths: boolean; declaredPaths: string[]; subIssues: number; body: string;
    labels?: RowFacts["labels"]; blockedBy?: RowFacts["blockedBy"];
} | null {
  return lookup(() => {
    // #2241: `labels` and `blockedBy` ride the SAME call, because `waitingOn` reads all three of the row's
    // waiting conditions off one object and a second `issue view` would be a second round trip per held row.
    const view = rows().rowShapeFactsOf({ repo, number: issueNumber, run });
    const body = view.body;
    // `declaredRegionFiles` is the tree's own parser, not a second reading of the Region: #941 taught it
    // directory items, #975 root-level files, #999 fenced extensionless paths. A row whose Region it reads
    // as empty is a row naming no file -- which is what "the deliverable is not a commit" looks like.
    const declared = declaredRegionFiles(body ?? "") ?? [];
    // `view.subIssues` is GitHub's OWN sub-issue link, written by `row-file --parent`. It cannot be self-applied the way a
    // label can: filing the sub-row is what creates it.
    return { declaresPaths: declared.length > 0, declaredPaths: declared,
      subIssues: view.subIssues,
      body: body ?? "", labels: view.labels, blockedBy: view.blockedBy };
  });
}

/**
 * Which PR (if any) would close `issueNumber`, and what state it is in -- #989 removed the check-state
 * read, so this reports the PR's STATE and nothing about its colour.
 *
 * `closedByPullRequestsReferences` is resolved server-side by GitHub, never a `Closes #N` regex over a
 * PR body -- the same discipline `merge-guard.ts`'s `lookupClosingIssues` already applies in reverse.
 * `null` on a failed lookup; `{ number, state: "OPEN"/"MERGED"/"CLOSED" }` when a closing PR exists; an
 * issue with NO closing PR at all (nobody has opened one yet) is reported as `undefined`, distinct from a
 * failed lookup -- "nothing to check" and "could not ask" are different states, and `isInBuild` reads them
 * differently: an abandoned (CLOSED) PR leaves the row in build, no PR at all likewise, a MERGED one does
 * not.
 *
 *
 * @param issueNumber the row's issue number
 * @param [deps] the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo `repo` is the tracker the row lives in
 */
export function lookupClosingPrHealth(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): { number: number; state: "OPEN" | "MERGED" | "CLOSED"; } | undefined | null {
  return lookup(() => {
    const nodes = rows().closingPullsOf({ repo, number: issueNumber, run });
    if (nodes.length === 0) return undefined;
    // MOST RECENT (last) reference wins -- an issue can accumulate more than one over its life (a
    // reverted fix reopened and closed by a second PR); the newest is the one that matters now.
    const pr = nodes[nodes.length - 1];
    // #989: THE CHECK STATE IS NOT READ ANY MORE, and removing it removed two network calls per held row
    // for a value nothing consumed. B2 asks whether a row is in build; a PR's colour answers a question
    // nobody is asking here, and `row-claim-session-eligibility.test.ts` had one case taking 8.4 SECONDS
    // because an un-injected fixture reached the real API through that path.
    return { number: pr.number, state: pr.state };
  });
}

/**
 * #2126: WHICH PULL REQUEST OF THIS ROW'S IS STILL OPEN -- the one whose review health decides whether the
 * row is work needing this session's action. Only an OPEN one qualifies: a merged pull request is delivered
 * and a closed one is abandoned, and neither is outstanding work whatever its last verdict said.
 *
 * The closing pull request wins over a declared delivery when both are open, because `Closes:` is GitHub's
 * own resolution and `Delivers:` is a body field this repository parses -- the stronger fact first. In
 * practice a row has at most one, since `Delivers:` exists precisely for rows whose pull request must say
 * `Closes: none`.
 */
export function openPrNumberOf(closing: { number: number; state: string; } | undefined, delivering: { number: number; state: string; } | undefined): number | undefined {
  if (closing && closing.state === "OPEN") return closing.number;
  if (delivering && delivering.state === "OPEN") return delivering.number;
  return undefined;
}
