#!/usr/bin/env node
/**
 * Nothing here spawns `git`, on purpose: every lookup goes through `gh`, which needs no `sandboxGitEnv()` scrub, and `git-spawn-classification.test.ts` discovers only files that spawn `git`, so a `git` call added here would go unchecked.
 */
import { REPO } from "../project-identity.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { readClaimedRows } from "../ticket-port/rows-by-label.ts";
import { declaredRegionFiles, regionCovers } from "../region-paths.ts";
import { headMatches, reviewVerdict } from "../review/review-verdict.ts";
import { ANSWER_PREFIX, todayIso, waitingOn } from "../waiting-condition.ts";
import { SESSION_PREFIX } from "../project-vocabulary.ts";

/**
 * A pull request that declares it delivers this row without closing it, and whether it actually proposes one of the row's own Region paths.
 * `Closes:` cannot express a row whose done-when needs a step after the merge, such as a host install, so the pull request declares `Delivers:` in its body instead. A bare cross-reference is too loose, since a pull request that merely mentions a row is one too, so the declaration is what separates a delivery from a mention. The declaration is honoured only with a changed Region path, because a declaration alone is a claim by its own author.
 */
type DeliveringPr = { state: "OPEN" | "MERGED" | "CLOSED", proposesRegionPath: boolean };

/**
 * One side of a review at one head: the GitHub review state, and the org session the verdict's own opener line names. `by` is `null` when the opener named nobody, never defaulted to a name.
 */
type ReviewSide = { state: string, by: string | null };

/**
 * Contradictory verdicts at one head, which lift the refusal rather than make one.
 */
type ReviewDispute = { head: string, approved: ReviewSide, refused: ReviewSide };

/**
 * One open pull request's review health. `reviewDecision` is GitHub's own field, which outlives the head it was posted on; `dispute` is `null` unless two different named reviewers disagree at that head.
 * `authorCommitsSinceReview` counts the non-merge commits authored by the answerer (the pull request's author, or a session's `claude` co-author) committed after the latest refusal, which tells "nobody has answered" from "answered, waiting on a re-read". Absent reads as zero.
 */
type PrReviewHealth = { number: number, head: string, reviewDecision: string | null,
  dispute: ReviewDispute | null, authorCommitsSinceReview?: number };

export type RowFacts = { number: number, declaresPaths: boolean, subIssues: number,
  closingPr: { state: "OPEN" | "MERGED" | "CLOSED" } | undefined,
  deliveringPr?: DeliveringPr, openPrNumber?: number,
  openPrReview?: PrReviewHealth,
  body?: string, labels?: ({ name?: string } | string)[],
  blockedBy?: { nodes?: { number?: number, state?: string }[] } };

/**
 * The verdict, pure: `null` when nothing blocks, including when the lookup could not ask, which its caller reports separately.
 * The refusal names the row, not a pull request, because the row is what is in build, and it names both ways out, since a refusal a reader cannot follow is a common failure. A parent whose sub-rows were filed without `--parent` reads as in build, because the sub-issue link exists only where `row-file --parent` made it, and a test pins that as a known limitation.
 * The unanswered-refusal clause is checked second on purpose: a population that has always been refused must keep the refusal it has always been given, word for word.
 * The sub-issue remedy uses `-F`, not `-f`, because `-f` sends a string and the endpoint requires an integer. A named remedy that fails is worse than none, because the reader debugs the remedy instead of doing the work.
 *
 * @param rows every other row this session holds
 * @param nowMs the caller's clock, in milliseconds since the epoch, injected so a test can move time
 * @param where the tracker the rows are in
 * @param where.repo the tracker's repository, named in the sub-issue remedy, which must run as printed
 */
export function inBuildReason(rows: readonly RowFacts[], nowMs: number = Date.now(), { repo = REPO }: { repo?: string; } = {}): string | null {
  const inBuild = rows.find((row) => inBuildAndNotWaiting(row, nowMs));
  if (!inBuild) return unansweredRefusalReason(rows);
  return `#${inBuild.number} is IN BUILD: you hold it, no PR that is open or merged closes it, and its `
    + "Region declares files somebody still owes a commit for. Finish it, or `decline` it, before claiming "
    + "another (this is B2: one ROW in build per session -- an open PR no longer blocks a claim).\n"
    + `  If #${inBuild.number} is a PARENT whose sub-rows were filed without \`--parent\`, link one with \``
    + `gh api repos/${repo}/issues/${inBuild.number}/sub_issues -F sub_issue_id=<id>\` and this refusal lifts.`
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
function inBuildAndNotWaiting(row: RowFacts, nowMs: number): boolean {
  return isInBuild(row) && waitingOn(row, todayIso(new Date(nowMs)), nowMs) === null;
}

/**
 * Whether somebody still owes a commit for this row: it is in build when no pull request that is open or merged closes it, no declared delivery proposes its commits, it declares a path, and it has no sub-issues.
 * A closed pull request that never merged proposes nothing, so an abandoned one leaves the row in build. The closed check never fires under today's query, which hides closed pull requests, and it stays as a guard against a future query that shows them.
 * `declaresPaths` is false both for a row naming no path and for one whose paths the parser cannot read, so the second kind reads as not owing a commit; the fix belongs in the parser.
 *
 * @param row the row's facts, as `rowFactsFor` builds them
 */
export function isInBuild(row: RowFacts): boolean {
  if (row.closingPr && row.closingPr.state !== "CLOSED") return false;
  if (proposedByDeclaredDelivery(row.deliveringPr)) return false;
  if (!row.declaresPaths) return false;
  return !(row.subIssues > 0);
}

/**
 * A closed pull request proposes nothing, and a declaration that changes no path the Region declares is an author's claim rather than a proposal. A remedy must not let a row be cleared by a pull request that never proposed its commits.
 *
 * @param delivering the declared delivery, if there is one
 */
function proposedByDeclaredDelivery(delivering: DeliveringPr | undefined): boolean {
  if (delivering === undefined) return false;
  return delivering.state !== "CLOSED" && delivering.proposesRegionPath;
}

/**
 * The remedy for a pull request that proposes the row's commits but must not close the row, because its done-when needs a host install, a deploy or a measurement after the merge. It is the third way out because `decline` would orphan a green, reviewed pull request whose commits are already proposed.
 * It names both conditions, because a remedy whose second half is a secret is followed exactly and refused anyway. The field is a body line rather than a label or a branch name, because one label per row number rots the vocabulary. It is optional and unchecked, not required by the body checker, because a field the gate requires is a different row with a different blast radius.
 *
 * @param issueNumber the row's issue number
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
 * The fourth way out. It names the three conditions `waitingOn` reads, so a reader whose row waits on a machine run can tell which fact was wrong. A passed `Not-before:` is not offered as a remedy, because a remedy whose fine print is a secret is the same failure as one that does not work.
 *
 * @param issueNumber the row's issue number
 */
function waitingRemedy(issueNumber: number): string {
  return `\n  If #${issueNumber} is genuinely WAITING on something no commit of yours can hasten -- a machine run, `
    + "a date, another row, an answer -- declare it and this refusal lifts: a `Not-before: YYYY-MM-DDTHH:MM:SSZ` "
    + "line still in the future, `gh issue edit " + issueNumber + " --add-blocked-by <row>` on an OPEN row, or an "
    + `\`${ANSWER_PREFIX}<session>\` label. It reads no such condition on #` + issueNumber + " now (a `Not-before:` that "
    + "has passed, or one that is malformed, is not one), so the row counts as work you can do today.";
}

/**
 * GitHub's two deciding review states. The split in `disputeAtHead` names these two rather than excluding the others, so a review state GitHub adds later is not read as a side of a disagreement.
 */
const APPROVED = "APPROVED";
const CHANGES_REQUESTED = "CHANGES_REQUESTED";

/** A commit the sweep or a `git pull` writes rather than an author: GitHub's own default merge headlines. */
const MERGE_HEADLINE = /^Merge (?:branch|pull request|remote-tracking branch)\b/;

/**
 * The co-author a session's commit carries: the trailer GitHub resolves to the login `claude`. It is a second identity, because an agent's commit is not attributed to the pull request's author login, so matching that login alone would refuse a session's own answer.
 */
const SESSION_CO_AUTHOR_LOGIN = "claude";

type PrCommit = { messageHeadline?: string, committedDate?: string, authors?: { login?: string }[] };

/**
 * The refusal for the first row that has an unanswered refusal, or `null`. It names the pull request, because the reader has to be able to open it. It also names what does not lift it, since a reader whose head has moved since the verdict will reasonably believe the refusal is stale, and it names the escape, so a disputed pull request is not read as a refusal with a broken remedy.
 *
 * @param rows the held rows, with their facts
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
 * A pull request whose reviewer has asked for changes is waiting on its author rather than on a reviewer, so it is work for this session; one awaiting review is not, and one new row may sit beside it.
 * The discriminator is `reviewDecision` rather than the head, because a bot's automatic merge moves the head with zero author commits, so a head-keyed guard would be cleared by a bot minutes after the refusal. `reviewDecision` still reads `CHANGES_REQUESTED` after those merges, because `dismiss_stale_reviews` is false, so a refusal outlives the head it was posted on.
 * Contradictory verdicts at one head are not refused, because a guard with no exit for a dispute converts a review disagreement into a stalled engineer.
 * An author's commit (not a merge) after the latest refusal lifts the refusal, because the author has done what the refusal asks. A capped "answered" state would bind the session until a reviewer acted, which is the stall this clause exists to avoid. A trivial commit buys a second row in flight but no merge, since `main` still requires an approving review, and a reviewer who re-refuses restores the cap.
 *
 * @param row the held row, with its facts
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
 * How many open pull requests one review-health read takes. `gh pr list` defaults to thirty, a window nobody can see: a session's own pull request falling past it would read as no refusal, and the clause would go quiet exactly when the queue is busiest. Two hundred is far past what the repository carries, and `row-claim` already reads every open pull request once for B4's file overlap, so this read costs no extra call.
 */
export const OPEN_PR_LIMIT = 200;

/**
 * How much of a sha a message prints: eight, the length this repository's review convention writes, so a reader can match a refusal against its verdict.
 */
const HEAD_DISPLAY_CHARS = 8;

/** A `Delivers:` line of its own, the way `Acceptance:` and `Closes:` are lines of their own. */
const DELIVERS_LINE = /^[ \t]*(?:\*\*)?Delivers:(?:\*\*)?[ \t]*(.*)$/gim;
const ROW_REFERENCE = /#(\d+)\b/g;

/**
 * Every other row `mySession` holds, with the facts `isInBuild` needs: `null` on any failed sub-lookup, because an inconclusive answer must never read as "nothing in build", which would silently defeat the rule this file exists to enforce.
 *
 * @param mySession the session whose held rows are looked up
 * @param excludeIssueNumber the row being claimed right now, never checked against itself
 * @param deps the seams the lookups run through: the runner, the log and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.log the log a failed lookup is reported to
 * @param deps.repo the tracker the rows are in
 */
export function lookupHeldRows(mySession: string, excludeIssueNumber: number, deps: { run?: (args: string[]) => string; log?: (line: string) => void; repo?: string; } = {}): RowFacts[] | null {
  const otherHeld = lookupOtherHeldIssues(mySession, excludeIssueNumber, deps);
  if (otherHeld === null) return null;
  const rows: RowFacts[] = [];
  const complete = otherHeld.every((issueNumber) => {
    const facts = rowFactsFor(issueNumber, deps);
    if (facts !== null) rows.push(facts);
    return facts !== null;
  });
  return complete ? withReviewHealth(rows, deps) : null;
}

/**
 * Every other issue `mySession` currently holds (`in-progress` + `session:<name>`), excluding the row being claimed right now: `null` on a failed lookup, never `[]`, because a network failure must never read as "holds nothing".
 * The claimed rows are the one list the claim already reads, so no search is needed, and the session's own are told apart by their `session:` label.
 *
 * @param mySession the session whose held rows are looked up
 * @param excludeIssueNumber the row being claimed right now, never checked against itself
 * @param deps the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo the tracker whose rows are read
 */
export function lookupOtherHeldIssues(mySession: string, excludeIssueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): number[] | null {
  return lookup(() => {
    const mine = `${SESSION_PREFIX}${mySession}`;
    return readClaimedRows({ run, repo })
      .filter((row) => row.labels.some((label) => label.name === mine))
      .map((row) => row.number).filter((n) => n !== excludeIssueNumber);
  });
}

/**
 * It is not made when no held row has an open pull request, so the refusal B2 has always made costs the same calls as before. A failed read refuses nothing, because this clause can only ever create a refusal, so an unanswerable read must not manufacture one.
 *
 * @param rows the held rows, with their facts
 * @param deps the seams the read runs through
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo the tracker the pull requests are read from
 */
function withReviewHealth(rows: RowFacts[], deps: { run?: (args: string[]) => string; repo?: string; }): RowFacts[] {
  if (!rows.some((row) => row.openPrNumber !== undefined)) return rows;
  const health = lookupOpenPrReviewHealth(deps);
  if (health === null) return rows;
  const byNumber = new Map(health.map((pr) => [pr.number, pr]));
  const reviewed = rows.map((row) => {
    const review = row.openPrNumber === undefined ? undefined : byNumber.get(row.openPrNumber);
    return review === undefined ? row : { ...row, openPrReview: review };
  });
  for (const row of reviewed) escalateDisputeToCeo(row, deps);
  return reviewed;
}

/**
 * Every open pull request's review health: one `pr list` over the whole queue, never one per held row, because a per-row read would undo the measurement that justified removing the per-row calls. It reads `commits` only for each pull request that is `CHANGES_REQUESTED`.
 * A failure is logged, because a `null` read makes B2 refuse nothing, which is right for an unanswerable read but wrong to do silently. The log names GitHub's own reason, because that is what turns a diagnosis from hours into minutes.
 *
 * @param where the seams the read runs through
 * @param where.run runs a `gh` command and returns what it printed
 * @param where.log the log a failed read is written to
 * @param where.repo the tracker whose pull requests are read, since a row's pull request is the one its own tracker names
 */
export function lookupOpenPrReviewHealth({ run = gh, log = (line) => process.stderr.write(`${line}\n`), repo = REPO }: { run?: (args: string[]) => string; log?: (line: string) => void; repo?: string; } = {}): PrReviewHealth[] | null {
  try {
    return readOpenPrReviewHealth(run, repo);
  } catch (error) {
    log(`B2 review-health read FAILED: ${reasonOf(error)}; claims are not being checked for unanswered refusals`);
    return null;
  }
}

function readOpenPrReviewHealth(run: (args: string[]) => string, repo: string): PrReviewHealth[] {
  const parsed = rows().openPullReviewsOf({ repo, limit: OPEN_PR_LIMIT, run });
  return parsed.map((pr) => {
    const refused = pr.reviewDecision === CHANGES_REQUESTED;
    return { number: pr.number, head: pr.headRefOid ?? "",
      reviewDecision: pr.reviewDecision ?? null, dispute: disputeAtHead(pr),
      authorCommitsSinceReview: authorCommitsSinceRefusal({ ...pr, commits: refused ? commitsOf(pr.number, run, repo) : [] }) };
  });
}

/**
 * The one place `commits` is read, per pull request: `authorCommitsSinceRefusal` returns zero without a refusal, so only a pull request GitHub reports as `CHANGES_REQUESTED` needs it. The list read cannot include `commits`, because GitHub refuses the whole query when it does.
 *
 * @param number the pull request's number
 * @param run runs a `gh` command and returns what it printed
 * @param repo the tracker the pull request is in
 */
function commitsOf(number: number, run: (args: string[]) => string, repo: string): PrCommit[] {
  return rows().commitsOfPull({ repo, number, run });
}

/**
 * The contradictory verdicts at the pull request's current head, or `null`. Verdicts are read from `reviews`, not `latestReviews`, and from the review body, not `author.login`, because org sessions share one GitHub identity and `latestReviews` keeps only one review per account; the reviewer's name is the verdict's own `, by <name>:` opener, which `reviewVerdict` parses.
 * An unattributed side is dropped before the pairing, because one named verdict against an unattributed one would read as two reviewers when it may be the same one writing twice. An unattributed pair is not a dispute for the same reason, and a reversal is an ordinary unanswered refusal.
 * Each name counts only at its latest verdict, because a superseded verdict paired with another reviewer's refusal would wave the claim through as a dispute that had already resolved itself.
 * Order comes from `submittedAt`, with the array as the fallback, so "latest" is a claim about time rather than array position. A `COMMENTED` or `DISMISSED` review supersedes nothing, because only verdicts are collapsed.
 *
 * @param pr the pull request, with its head and its reviews
 * @param pr.headRefOid the head commit the reviews are compared with
 * @param pr.reviews the reviews on the pull request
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
    .filter((side) => side.by !== null)
    .filter((side) => side.state === APPROVED || side.state === CHANGES_REQUESTED);
  const current = [...new Map(named.map((side) => [side.by, side])).values()];
  const approvals = current.filter((side) => side.state === APPROVED);
  const refusals = current.filter((side) => side.state === CHANGES_REQUESTED);
  const pairs = approvals.flatMap((approved) => refusals
    .filter((refused) => refused.by !== approved.by)
    .map((refused) => ({ approved, refused })));
  return pairs.length === 0 ? null : { head, ...pairs[0] };
}

/**
 * Reviews oldest first: by `submittedAt` when every one carries it, otherwise exactly as given, because re-sorting by an absent stamp would silently reorder them.
 *
 * @param reviews the reviews, in the order given
 */
function oldestFirst<T extends { submittedAt?: string }>(reviews: T[]): T[] {
  if (!reviews.every((review) => typeof review.submittedAt === "string" && review.submittedAt !== "")) {
    return reviews;
  }
  return [...reviews].sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
}

/**
 * How many commits the author has pushed since the latest refusal, with merges and other identities not counted.
 * Merge commits are excluded, because the freshness sweep moves the head with zero author work, so counting them would reopen what the refusal clause closed. `gh pr list` has no parent list, so a merge is recognised by its headline; an author's own conflict merge is excluded too, which errs toward refusing.
 * A non-merge commit by somebody else does not count, which `isAnswererCommit` checks.
 * Every unreadable input counts zero, because a refusal or commit that cannot be placed on the timeline or attributed proves no answer. Ties are not answers, and `gh` returns at most the first hundred commits, so a longer pull request can under-count toward refusing.
 *
 * @param pr the pull request's author, reviews and commits
 * @param pr.author its author
 * @param pr.author.login the author's login, which is one of the two identities an answer carries
 * @param pr.reviews its reviews, with their states and times
 * @param pr.commits its commits
 */
export function authorCommitsSinceRefusal(pr: {
        author?: { login?: string; };
        reviews?: { state?: string; submittedAt?: string; }[];
        commits?: PrCommit[];
    }): number {
  const refusedAt = (pr.reviews ?? [])
    .filter((review) => review.state === CHANGES_REQUESTED)
    .map((review) => Date.parse(review.submittedAt ?? ""))
    .filter((time) => !Number.isNaN(time))
    .reduce((latest, time) => Math.max(latest, time), Number.NEGATIVE_INFINITY);
  if (refusedAt === Number.NEGATIVE_INFINITY) return 0;
  return (pr.commits ?? []).filter((commit) => !MERGE_HEADLINE.test(commit.messageHeadline ?? "")
    && Date.parse(commit.committedDate ?? "") > refusedAt
    && isAnswererCommit(commit, pr.author?.login)).length;
}

/**
 * Whether a commit is the answerer's: it carries the pull request's author login or the session co-author login. A commit with no readable `authors` proves nothing, which is the safe direction: it reads as not an answer.
 *
 * @param commit the commit, with its authors
 * @param prAuthor the pull request's author login, if known
 */
function isAnswererCommit(commit: PrCommit, prAuthor: string | undefined): boolean {
  return (commit.authors ?? []).some((author) => author.login !== undefined
    && (author.login === SESSION_CO_AUTHOR_LOGIN || author.login === prAuthor));
}

/**
 * What GitHub said, rather than what `execFileSync` wrapped it in: a refused query's reason is on the error's `stderr`, and `message` only says the command failed.
 *
 * @param error the error a `gh` call threw
 */
function reasonOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown })?.stderr;
  const text = String(stderr ?? "").trim() || (error instanceof Error ? error.message : String(error));
  return text.replace(/\s+/g, " ");
}

/**
 * A dispute is escalated as a label rather than a comment, because the org can act on what GitHub records and cannot act on what a session merely learns. The write sits beside the read, because the claim guard is the only thing looking at the dispute when it is found.
 * It is idempotent, because a claim may drive this twice: a row already awaiting `ceo` is left as it is. A failed write never fails the claim, because it is reported with the dispute in full so the label can be put on by hand. Removing the answer label is the act of answering, so the escalation needs no other memory of the dispute.
 *
 * @param row the held row whose open pull request carries the dispute
 * @param deps what writing the label takes
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.log the log a failed write is reported to, on stderr
 * @param deps.repo the tracker the row lives in
 * @returns whether the label was written by this call
 */
export function escalateDisputeToCeo(row: RowFacts, { run = gh, log = (line) => process.stderr.write(`${line}\n`), repo = REPO }: { run?: (args: string[]) => string; log?: (line: string) => void; repo?: string; } = {}): boolean {
  const review = row.openPrReview;
  const dispute = review?.dispute;
  if (!review || !dispute) return false;
  return labelDispute({ row, review, dispute }, { run, log, repo });
}

/** A held row whose pull request carries opposite verdicts at one head. */
type Disputed = { row: RowFacts; review: NonNullable<RowFacts["openPrReview"]>; dispute: NonNullable<NonNullable<RowFacts["openPrReview"]>["dispute"]> };

/** What writing the dispute's label takes: the runner, the log and the tracker. */
type LabelDeps = { run: (args: string[]) => string; log: (line: string) => void; repo: string };

/**
 * Puts `ceo`'s answer label on the disputed row unless it has it. Answers whether this call wrote it; a failed write goes to the log of `deps`.
 *
 * @param disputed the held row and its dispute
 * @param deps what writing the label takes
 */
function labelDispute(disputed: Disputed, deps: LabelDeps): boolean {
  const label = `${ANSWER_PREFIX}ceo`;
  try {
    if (rows().rowCarriesLabel({ repo: deps.repo, number: disputed.row.number, label, run: deps.run })) return false;
    return writeDisputeLabel(disputed, label, deps);
  } catch (error) {
    deps.log(couldNotLabel(disputed, label, error as Error));
    return false;
  }
}

function writeDisputeLabel({ row, review, dispute }: Disputed, label: string, { run, log, repo }: LabelDeps): true {
  rows().ensureLabelIn({ repo, name: label, run });
  rows().addLabelToRowIn({ repo, number: row.number, label, run });
  rows().commentOnIssue({ repo, issue: row.number, body: disputeComment(row.number, review, dispute), run });
  log(`row-claim: #${review.number} carries OPPOSITE verdicts at \`${dispute.head.slice(0, HEAD_DISPLAY_CHARS)}\` `
    + `(\`${dispute.approved.by}\` approved, \`${dispute.refused.by}\` asked for changes), so the claim `
    + `is NOT refused and #${row.number} now carries \`${label}\` (#2126).`);
  return true;
}

function couldNotLabel({ row, review, dispute }: Disputed, label: string, error: Error): string {
  return `row-claim: could not label #${row.number} \`${label}\` for the review dispute on #${review.number} `
    + `at \`${dispute.head.slice(0, HEAD_DISPLAY_CHARS)}\` (${error.message}). The claim still `
    + `proceeds; put \`${label}\` on #${row.number} by hand so ceo can see it.`;
}

/**
 * The dispute, written where `ceo` reads it: it names both verdicts and the head they share, because the next reader's first question is whether the guard is broken.
 *
 * @param issueNumber the row's issue number
 * @param review the pull request's review health
 * @param dispute the contradictory verdicts
 */
function disputeComment(issueNumber: number, review: PrReviewHealth, dispute: ReviewDispute): string {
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
 * One held row's facts: `null` on any failed sub-lookup, for the reason `lookupHeldRows` gives.
 * The delivery lookup is made only for a row that would otherwise be in build, because a row already cleared cannot be cleared harder, so asking would spend a call on a question whose answer changes nothing.
 * A failed delivery lookup leaves the row in build rather than failing the read, because that clause can only clear a row, so `null` would turn every refusal into silence the moment GraphQL failed.
 * An absent `labels` or `blockedBy` reads as no wait, so a lookup that did not carry them leaves the row in build. The open pull request's number stays at row level rather than inside `closingPr`, because a test compares the two shapes whole and their keys must not move.
 *
 * @param issueNumber the held row's issue number
 * @param deps the seams the lookups run through
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo the tracker the row is in
 */
function rowFactsFor(issueNumber: number, deps: { run?: (args: string[]) => string; repo?: string; } = {}): RowFacts | null {
  const closing = lookupClosingPrHealth(issueNumber, deps);
  if (closing === null) return null;
  const shape = lookupRowShape(issueNumber, deps);
  if (shape === null) return null;
  const facts: RowFacts = { number: issueNumber, declaresPaths: shape.declaresPaths, subIssues: shape.subIssues,
    body: shape.body, labels: shape.labels, blockedBy: shape.blockedBy,
    closingPr: closing === undefined ? undefined : { state: closing.state },
    openPrNumber: openPrNumberOf(closing, undefined) };
  if (!isInBuild(facts)) return facts;
  const delivering = lookupDeliveringPr(issueNumber, deps);
  if (delivering === null || delivering === undefined) return facts;
  return { ...facts, openPrNumber: openPrNumberOf(closing, delivering),
    deliveringPr: { state: delivering.state,
      proposesRegionPath: delivering.changedPaths.some(
        (path) => shape.declaredPaths.some((entry) => regionCovers(entry, path))) } };
}

/**
 * What a row declares, and whether anyone owes a commit for it, each read from the tracker rather than a label. `null` on a failed lookup, never a guess.
 * The declared paths themselves are returned, not only whether there are any, because re-parsing the body a second time is how two readings of one Region drift apart.
 * `labels` and `blockedBy` ride the same call, because `waitingOn` reads all three of the row's waiting conditions off one object, and a second read would be a second round trip per held row. `declaredRegionFiles` is the tree's own parser, so a row whose Region it reads as empty names no file.
 * The sub-issue link cannot be self-applied the way a label can, because filing the sub-row is what creates it.
 *
 * @param issueNumber the row's issue number
 * @param deps the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo the tracker the row lives in
 */
export function lookupRowShape(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): {
    declaresPaths: boolean; declaredPaths: string[]; subIssues: number; body: string;
    labels?: RowFacts["labels"]; blockedBy?: RowFacts["blockedBy"];
} | null {
  return lookup(() => {
    const view = rows().rowShapeFactsOf({ repo, number: issueNumber, run });
    const body = view.body;
    const declared = declaredRegionFiles(body ?? "") ?? [];
    return { declaresPaths: declared.length > 0, declaredPaths: declared,
      subIssues: view.subIssues,
      body: body ?? "", labels: view.labels, blockedBy: view.blockedBy };
  });
}

/**
 * The pull request that declared it delivers this row, with the paths it actually changes, or `undefined` when nothing declared a delivery.
 * It is read off GitHub's own cross-reference timeline rather than a search over pull request bodies, because those events are computed server-side and have no search index to lag behind an edit. The timeline is only the candidate set, and `deliveredRowsDeclaredBy` is the filter. A cross-reference from an issue arrives as an empty object, so the number is what tells a pull request apart. The most recent declaring pull request wins, because a redone delivery declares itself again and the newest describes the tree now.
 * Both reads go to the end of their connection, with no time window, because a window gave a silent wrong answer. A pull request that delivers the row without saying so stays out, which is the safe case, and the refusal names the line to add. It cannot see whether a non-commit step happened, since the row stays open until a person meets its own done-when.
 * `null` on a failed lookup, and `undefined` when nothing declared a delivery, because "could not ask" and "nobody declared one" are different states.
 *
 * @param issueNumber the row's issue number
 * @param deps the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo the tracker the row lives in
 */
export function lookupDeliveringPr(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): { number: number; state: "OPEN" | "MERGED" | "CLOSED"; changedPaths: string[]; } | undefined | null {
  return lookup(() => {
    const declaring = rows().crossReferencingPullsOf({ repo, number: issueNumber, run })
      .filter((source) => source.number !== undefined
        && deliveredRowsDeclaredBy(source.body ?? "").includes(issueNumber));
    if (declaring.length === 0) return undefined;
    const pr = declaring[declaring.length - 1];
    const number = (pr.number as number);
    return { number, state: (pr.state as any), changedPaths: rows().changedPathsOfPull({ repo, number, run }) };
  });
}

/**
 * The rows a pull request body declares it delivers. A `Delivers:` line of its own, like every other body field this repository parses, so a row number cited in prose declares nothing.
 * More than one row per line is taken (`Delivers: #2000, #2002`), because one pull request can carry two rows' commits, and a grammar that silently took only the first would clear one row and hold the other with nothing to say why.
 *
 * @param body a pull request body, possibly empty
 * @returns every row number declared, in declaration order, without repeats
 */
export function deliveredRowsDeclaredBy(body: string): number[] {
  const declared: Set<number> = new Set();
  for (const [, list] of (body ?? "").matchAll(DELIVERS_LINE)) {
    for (const [, number] of list.matchAll(ROW_REFERENCE)) declared.add(Number(number));
  }
  return [...declared];
}

/**
 * The pull request that would close `issueNumber`, and its state, or `undefined` when none closes it, or `null` on a failed lookup.
 * It is found through GitHub's own closing references, not a `session:` label, which is a manual hold most open pull requests never carry, nor a branch name, which does not always encode its issue. The most recent reference wins, because an issue can gather more than one closing pull request over its life and the newest is the one that matters now.
 * It reports the state only, not the checks' colour. `isInBuild` treats an abandoned pull request and no pull request alike.
 *
 * @param issueNumber the row's issue number
 * @param deps the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo the tracker the row lives in
 */
export function lookupClosingPrHealth(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): { number: number; state: "OPEN" | "MERGED" | "CLOSED"; } | undefined | null {
  return lookup(() => {
    const nodes = rows().closingPullsOf({ repo, number: issueNumber, run });
    if (nodes.length === 0) return undefined;
    const pr = nodes[nodes.length - 1];
    return { number: pr.number, state: pr.state };
  });
}

/**
 * Which of the row's pull requests is still open, since only an open one is outstanding work: a merged one is delivered and a closed one is abandoned.
 * The closing pull request wins over a declared delivery when both are open, because `Closes:` is GitHub's own resolution and `Delivers:` is a body field this repository parses, so the stronger fact comes first. In practice a row has at most one, since `Delivers:` exists for rows whose pull request must say `Closes: none`.
 *
 * @param closing the pull request that closes the row, if any
 * @param delivering the pull request that declares a delivery, if any
 */
function openPrNumberOf(closing: { number: number; state: string; } | undefined, delivering: { number: number; state: string; } | undefined): number | undefined {
  if (closing && closing.state === "OPEN") return closing.number;
  if (delivering && delivering.state === "OPEN") return delivering.number;
  return undefined;
}
