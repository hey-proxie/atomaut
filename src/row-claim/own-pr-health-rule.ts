#!/usr/bin/env node
// RULE: DOES THE CLAIMING SESSION ALREADY HOLD A ROW IN BUILD? -- B2, #476, rewritten by #989.
//
// IT ASKED ABOUT A PULL REQUEST AND THE QUESTION IS ABOUT A ROW. Until #989 this refused while the
// session's own PR was open AT ALL, so a PR that was green and waiting only on its reviewer blocked its
// author from starting anything: #988 was green from 07:46Z and waited through a twelve-hour restart gap,
// with nothing its author could do. ceo granted a hand exception three times in one day and then ruled
// that an engineer does not wait on review -- as many PRs in review as it takes, ONE row in build.
//
// IN BUILD MEANS A CLAIMED ROW WHOSE OWN DELIVERABLE IS A COMMIT THAT DOES NOT EXIST YET. One sentence,
// and everything below reads it from the tracker rather than from a label a session applies to itself:
//
//   held        `in-progress` + `session:<name>`, which is what `lookupOtherHeldIssues` already finds
//   undelivered no PR that is OPEN or MERGED closes it. OPEN means the commit is proposed, MERGED means
//               it exists; a CLOSED-unmerged PR means neither, so an abandoned PR leaves the row in build
//   owed        its Region declares at least one path. A row that names files is one somebody owes a
//               commit for; one that names none is a settings change, a ruling, a measurement on the row
//   its own     it has no sub-issues. A parent's deliverable is its sub-rows' commits, not its own
//
// WHAT `owed` CANNOT SEE, and it is a property of the parser rather than of this rule: `declaredRegionFiles`
// answers `[]` both for "names no path" and for "names paths its grammar cannot read". #999 fixed one
// instance of the second today (a fenced extension-less path) and another is open (a Region written as
// prose naming an extension-less file). Such a row would read as "deliverable is not a commit" and fail to
// block. MEASURED across all 67 open rows (worker-capture, reviewing #1012): 64 declare paths, 1 has no
// Region, and 2 parse to `[]` -- #623 and #149, both correctly classified. No live instance, so this is a
// sentence rather than a guard; the fix belongs in the parser, where the next grammar gap will also land.
//
// MEASURED BEFORE IT WAS WRITTEN (#989's own row carries the workings). `closedByPullRequestsReferences`
// takes an `includeClosedPrs` argument defaulting to FALSE, so a closed-unmerged PR is invisible to the
// query below -- confirmed on real data, issues #79 and #93, whose abandoned PRs (#89, #107) appear only
// with the argument set. #159 is the case that decides the wording: it carries BOTH #172 CLOSED and #473
// MERGED, so "no PR at all" would have called a delivered row in build while "no PR that is OPEN or
// MERGED" gets it right. The explicit CLOSED filter below therefore never fires under today's query --
// it is a guard against a future one, said plainly so nobody deletes it as dead.
//
// "A unit is finished when the PR reads MERGED -- not when the local run is green." #472's owner
// reported a clean local run and moved on while CI went red; nine PRs sat red on their acceptance lines
// the same night with their owners asleep, every one a fault its author could have fixed in a minute.
//
// So `row-claim` refuses a NEW claim while the claiming session's own open PR is still open at all --
// naming it and whether it is RED (a required check failing) or simply not yet merged -- rather than
// letting a session open a second front while its first is unresolved.
//
// `behind` alone MUST NOT block, per `ceo`'s ruling: under strict branch protection every merge puts
// every other open PR behind, and #406 sat `behind=55` while being entirely healthy -- `update-branch`
// now fixes that without the owner. So this asks only whether the PR is OPEN (blocking, regardless of
// its own CI colour -- "one PR in flight" is the rule's own name) versus MERGED (clear) or CLOSED
// (abandoned, no longer in flight); the message additionally says whether it is RED, because a red PR
// and a green-but-not-yet-merged PR need the same refusal but a different next action.
//
// `Closes:` CANNOT SEE A ROW WHOSE DELIVERABLE IS A COMMIT **PLUS** A NON-COMMIT STEP -- #2026, and the
// second reading `undelivered` now takes. Measured live 2026-09-22 21:47Z: `worker-judge` held #2000,
// whose PR #2011 was OPEN and green on every required check, and was refused a claim on #2002. #2011
// declares `Closes: none` and is RIGHT to -- #2000's done-when requires `pnpm run host:install` to have
// been RUN on the agent host, and a `Closes #2000` would auto-close the row on merge, discarding the very
// step the row exists to guarantee. So the two declarations are in genuine conflict: `Closes: #2000`
// loses the host step, `Closes: none` holds the author in build indefinitely, and no wording satisfies
// both. It does not even clear on merge. Any row whose done-when a merge cannot satisfy -- a host install,
// a fleet deploy, a release dispatch, a measurement taken after a run -- is in that population.
//
// THE REMEDY: A `Delivers: #N` LINE IN THE PULL REQUEST BODY, HONOURED ONLY WHEN THAT PULL REQUEST
// ACTUALLY CHANGES A PATH THE ROW'S REGION DECLARES. Two halves, and the second is the one that matters:
// #2026 sets the bar that "a remedy must not let a row be cleared by a PR that never proposed its
// commits", and a declaration alone is a claim by its own author. The file check is what makes it a
// reading rather than a promise.
//
// A DECLARED, PARSED, TESTED BODY FIELD is this repository's own proven pattern -- `Acceptance:` and
// `Closes:` are merge-blocking body fields already (2026-09-17), so authors read and write them. It is
// deliberately NOT a new label (one label per row number rots the vocabulary, the lesson `branch:agent/...`
// taught) and NOT a branch-name convention (not every branch encodes its row, as this header says above).
//
// FOUND VIA GITHUB'S OWN CROSS-REFERENCE EVENTS, not a search over PR bodies: writing `#2000` anywhere in
// a PR body makes GitHub record a `CROSS_REFERENCED_EVENT` on that issue, server-side, with no search
// index to lag behind a body edit. **A cross-reference alone is far too loose** and the live data says so:
// probed 2026-09-23 on #2000, twenty of its cross-references were 13 issues and FOUR pull requests --
// #2011, which delivered it, and #2030, #2038 and #2044, which merely mention it. The `Delivers:`
// declaration is what separates the one from the three.
//
// BOTH READS GO TO THE END OF THEIR CONNECTION, and neither takes a window (the code host's `crossReferencingPullsOf` and
// `changedPathsOfPull`, `plugins/github/rows/rules-delivery.ts`): the window this replaced was a silent wrong answer, and the one bound
// that remains makes exceeding it a FAILED lookup rather than a short one. Said once, there, rather than twice.
//
// WHAT THIS READING CAN AND CANNOT SEE, stated the way `owed` above states its own gap, because #2026
// asked for exactly that:
//
//   CAN   a held row whose commits are proposed (OPEN) or landed (MERGED) by a pull request that declares
//         `Delivers: #N` on a line of its own AND changes at least one path the row's Region declares.
//   CANNOT a pull request that delivers the row and never says so. The row stays in build, which is
//         today's behaviour exactly -- so the unseen case is the SAFE one, and the refusal names the line
//         to add. Opt-in, and a refusal you can follow in one body edit.
//   CANNOT a delivery that changes no path the Region covers -- a rename that moves every declared path,
//         a Region written after the commits. Also stays in build; the author widens the Region or the
//         row is genuinely not what that PR proposed.
//   CANNOT anything about whether the NON-COMMIT step happened. It never claimed to: this clause says the
//         commit is proposed, and the row stays OPEN until its own done-when is met by a human.
//
// NOTHING OUTSIDE THIS FILE IS TAUGHT `Delivers:` -- the merge-blocking body checker still requires only
// `Acceptance:` and `Closes:`, so the line is optional and unchecked, and a PR that omits it is not red.
// That boundary is deliberate: #2026's Region is this rule and its test, and a field the gate REQUIRES is
// a different row with a different blast radius.

// #2126: AN UNANSWERED REFUSAL IS WORK NEEDING THIS SESSION'S ACTION, AND THAT IS WHAT B2 CAPS.
//
// #989's decision is NOT reversed and nothing below reverses it: one pull request awaiting review plus one
// new row stays legal, because waiting on a reviewer is not work. The gap is narrower -- a pull request
// whose reviewer HAS ASKED FOR CHANGES is not waiting on anybody but its author, and until this clause
// nothing counted it. Measured 2026-09-23: #2107 carried a `not convinced` from 10:37:46Z with no author
// response at all, and its own session was free to claim a fresh row.
//
// THE OBVIOUS DISCRIMINATOR IS DEFEATED BY A BOT, WHICH IS WHY IT IS NOT THE ONE USED. "Refuse while a
// not-convinced verdict stands AT THE CURRENT HEAD" would have caught neither measured case: #2107's
// verdict landed on `dfe72936` and the freshness sweep moved the head four times in half an hour --
// `787aecd4`, `5a9981d0`, `d45c1b00`, `6541b1ee` -- every one an automated `Merge branch 'main'` and ZERO
// author commits. A guard keyed on head identity is cleared automatically, by a bot, minutes after the
// refusal it was meant to hold.
//
// SO THE DISCRIMINATOR IS `reviewDecision`. It reads `CHANGES_REQUESTED` after all those merge commits
// precisely because `dismiss_stale_reviews` is false, so a refusal OUTLIVES the head it was posted on.
// One field, immune to merge noise, no heuristic about which commits "count", already populated by
// GitHub. (Not the repo's first reader of it: `packages/lab/src/packaging/branch-protection.test.ts`
// reads it too, and #2084's subject is that same outliving -- whichever lands second reuses the first's
// reader rather than adding a third.)
//
// THE ESCAPE IS NOT OPTIONAL, and the case that forced it is measured. #2105 carried, 57 seconds apart at
// the IDENTICAL commit `e1b8b7bc`, an APPROVED from `reviewer-2` and a CHANGES_REQUESTED from `reviewer`.
// Its author was handed an approval and a rejection of the same code inside a minute; walking away was
// close to rational, and a rule that encoded it as indiscipline would be wrong. So where a pull request
// carries contradictory verdicts at its current head the claim is NOT refused: it proceeds, and the row
// is labelled `answer:ceo` with the dispute written on it (`escalateDisputeToCeo`). A guard with no exit
// for a dispute converts a review disagreement into a stalled engineer, which is worse than what this
// clause fixes.
//
// WHO POSTED A VERDICT CANNOT BE READ FROM `author.login`, AND THIS IS THE PART THAT SURPRISED ME.
// Measured on #2105's five reviews: EVERY ONE is authored by `a11ign-bot`. `reviewer` and `reviewer-2`
// are org sessions sharing one GitHub identity, so GitHub itself sees one reviewer, keeps only the latest
// review per account in `latestReviews`, and a dispute detector keyed on the login would find none --
// defeated exactly the way the head-identity discriminator is. The reviewer's name lives in the review
// BODY, in this repo's own `, by <name>:` convention, and `reviewVerdict` (#1259) is already its parser.
// That is why the dispute read goes through `reviews`, not `latestReviews`, and through that parser
// rather than through `author`.

// FOUND VIA `closedByPullRequestsReferences`, THE REVERSE OF `merge-guard.ts`'s OWN `closingIssuesReferences`
// -- not a `session:*` label on the PR (that label is a manual HOLD, applied by `pr:hold`, and most open
// PRs never carry one) and not a branch-name convention (not every branch encodes its issue number). The
// one fact this whole fleet can rely on is which issue a PR's own `Closes #N` resolves, because GitHub
// computes it server-side. So: find the OTHER issues `mySession` currently holds (`in-progress` +
// `session:<name>`, excluding the row being claimed right now), and ask GitHub which PR would close each.
import { REPO } from "../project-identity.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { regionCovers } from "../region-paths.ts";
// #2126: the reviewer NAME is parsed by the tree's own verdict parser, never a second reading of the
// `, by <name>:` convention -- #1245/#1259 exist because six sessions each retyped one and two disagreed.
// #2126: `answer:<session>` is the org's own spelling for "somebody owes this row an answer", and
// removing the label IS the act of answering -- so the escalation needs nothing else to remember it.
import { ANSWER_PREFIX } from "../waiting-condition.ts";
import { CHANGES_REQUESTED, DELIVERS_LINE, HEAD_DISPLAY_CHARS, MERGE_HEADLINE, OPEN_PR_LIMIT, SESSION_CO_AUTHOR_LOGIN, disputeAtHead, disputeComment, isInBuild, lookupClosingPrHealth, lookupOtherHeldIssues, lookupRowShape, openPrNumberOf, reasonOf } from "./own-pr-health-rule-m1.ts";
import type { Disputed, PrCommit, PrReviewHealth, RowFacts } from "./own-pr-health-rule-m1.ts";
export { OPEN_PR_LIMIT, disputeAtHead, inBuildReason, isInBuild, lookupClosingPrHealth, lookupOtherHeldIssues, lookupRowShape, unansweredRefusal } from "./own-pr-health-rule-m1.ts";
export type { RowFacts } from "./own-pr-health-rule-m1.ts";
// #2619 (child 3d of #69): the `session:` prefix `lookupOtherHeldIssues` searches by, moved to the
// project's declared vocabulary.

// NO `git` SPAWN HERE, deliberately -- every lookup in this file goes through `gh` (issue/PR/GraphQL
// reads), which needs no `sandboxGitEnv()` scrub: that helper exists for `execFileSync("git", ...)`
// specifically (a leaked `GIT_DIR` redirects a spawned GIT call onto the wrong repository), and
// `git-spawn-classification.test.ts` discovers files spawning `git`, not `gh`. #455 found the real gap
// this shape can hide in `packages/agent-org/src/merge-guard/lookups.ts`; this file has no such call to have one in.

// #989: `colourFor` AND THE CHECK-STATE READ ARE GONE WITH THE VERDICT THAT USED THEM. B2 no longer asks
// whether a PR is red -- it asks whether a row is in build -- so a PR's colour answers a question nobody
// is asking here. Removing it took TWO network calls per held row with it, for a value nothing consumed:
// `row-claim-session-eligibility.test.ts` had a case taking 8.4 seconds because an un-injected fixture
// reached the real API through that path.

const ROW_REFERENCE = /#(\d+)\b/g;

/**
 * THE FULL LOOKUP, composed: every OTHER row `mySession` holds, with the facts `isInBuild` needs. `null`
 * on ANY failed sub-lookup -- an inconclusive answer must never read as "nothing in build", which would
 * silently defeat the rule this file exists to enforce.
 *
 *
 * @param mySession the session whose held rows are looked up
 * @param excludeIssueNumber the row being claimed right now -- never checked against itself
 * @param [deps] the seams the lookups run through: the runner, the log and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.log the log a failed lookup is reported to
 * @param deps.repo `repo` is the tracker the rows are in (#2617)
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
  return complete ? withReviewHealth(rows, deps) : null; // a failed lookup partway through is INCONCLUSIVE
}

/**
 * #2126: THE REVIEW-HEALTH READ, AND THE TWO CONDITIONS UNDER WHICH IT DOES NOT HAPPEN AT ALL.
 *
 * NOT MADE when no held row has an OPEN pull request -- which is the case for every row that is in build,
 * by definition, so the refusal B2 has always made still costs exactly the calls it always did. That is
 * behaviour rather than thrift: `row-claim-session-eligibility.test.ts` pins that a row in build is
 * reported WITHOUT B4's `pr list` round trip, and this read is a `pr list` too.
 *
 * A FAILED READ CLEARS NOTHING AND REFUSES NOTHING. This clause can only ever CREATE a refusal, so an
 * unanswerable read must not manufacture one -- the same reasoning `rowFactsFor`'s delivery clause states
 * in the opposite direction for the opposite reason. B2's existing teeth do not depend on this call.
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
 * #2126: EVERY OPEN PULL REQUEST'S REVIEW HEALTH -- one `pr list` over the whole queue, never one per held
 * row (#989 took two network calls per held row OUT of this path, and a clause that put one back would undo
 * the measurement that justified it), plus one `commits` read per pull request that is `CHANGES_REQUESTED`
 * and no other (#2316).
 *
 * `null` on a failed read, the convention every lookup in this file shares -- BUT A FAILURE IS SAID ALOUD
 * (#2316). `null` makes B2 refuse nothing, which is the right direction for an unanswerable read and the
 * wrong thing to do silently: the read was off for hours behind a swallowed error. The line names GitHub's
 * own reason, because that is what turns a diagnosis from hours into minutes.
 * #2617: the pull requests read are the TRACKER's own (`repo`, default the first): B2 asks what a session's ROWS are doing, and a
 * row's pull request is the one its tracker's `closedByPullRequestsReferences` names.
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
 * #2316: THE ONE PLACE `commits` IS READ, PER PULL REQUEST. `authorCommitsSinceRefusal` counts commits
 * after the latest refusal and returns 0 for a pull request with no `CHANGES_REQUESTED` review, so only a
 * pull request GitHub itself reports as `CHANGES_REQUESTED` can have its answer read from here. Everything
 * else costs nothing extra: with none refused, the whole health read is still exactly one call. (The list
 * read's own fields never include `commits`: GitHub refused the whole query for it, #2316 -- the code host's
 * `openPullReviewsOf` holds that.)
 */
function commitsOf(number: number, run: (args: string[]) => string, repo: string): PrCommit[] {
  return rows().commitsOfPull({ repo, number, run });
}

/**
 * #2254: HOW MANY COMMITS THE AUTHOR HAS PUSHED SINCE THE LATEST REFUSAL, merges and other identities not
 * counted.
 *
 * THE MERGE EXCLUSION IS THE #2107 CONTROL: the freshness sweep moves the head with `Merge branch 'main'`
 * commits and ZERO author work, so counting them would reopen exactly what #2126 closed. `gh pr list`
 * gives no parent list, so a merge is recognised by its headline -- a conflict-resolving merge the AUTHOR
 * wrote is excluded too, which errs toward refusing, the safe direction.
 *
 * THE IDENTITY TEST IS THE SECOND CONTROL (`isAnswererCommit`): a non-merge commit from somebody else --
 * a formatter bot, a maintainer -- is not the author answering, and must not lift the cap.
 *
 * EVERY UNREADABLE INPUT COUNTS ZERO: no refusal with a `submittedAt`, or a commit with no `committedDate`
 * or no `authors`, cannot be placed on the timeline or attributed and so proves no answer. Ties are not
 * answers either (`>`, not `>=`). `gh` returns at most the first hundred commits, so a longer pull request
 * can under-count -- also toward refusing.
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
 * #2254: WHETHER A COMMIT IS THE ANSWERER'S. A bot's or a maintainer's ordinary commit (`Automated
 * formatting` by `github-actions[bot]`, a human's push) is not the author answering the refusal, so it
 * carries neither the pull request's author login nor the session co-author and does not count. A commit
 * with no readable `authors` proves nothing, which is the safe direction: it reads as not an answer.
 */
function isAnswererCommit(commit: PrCommit, prAuthor: string | undefined): boolean {
  return (commit.authors ?? []).some((author) => author.login !== undefined
    && (author.login === SESSION_CO_AUTHOR_LOGIN || author.login === prAuthor));
}

/**
 * #2126: THE ESCAPE'S OTHER HALF -- a dispute that is waved through SILENTLY is not an escape, it is a
 * hole. The chairman's 2026-09-19 direction is the rule being followed here: a conclusion that changes what
 * should happen next goes in a FIELD, not a comment, because the org can act on what GitHub records and
 * cannot act on anything a session merely learns. So the label is the escalation and the comment is only
 * its reasoning.
 *
 * THE ONE WRITE IN THIS FILE, and it is deliberate that it sits beside a read. The moment the claim guard
 * discovers the dispute is the only moment anything in this org is looking at it; deferring the write to a
 * caller would mean the caller had to be taught about a state it never asks about.
 *
 * IDEMPOTENT, because a claim may drive this twice (`sessionEligibilityReason`, then the `--blocked-by`
 * path): the row's existing labels are read first and a row already awaiting `ceo` is left exactly as it
 * is. A FAILED WRITE NEVER FAILS THE CLAIM -- it is reported on stderr with the dispute in full, so the
 * session can put the label on by hand, which is the one thing a swallowed error would have cost.
 *
 *
 * @param row the held row whose open pull request carries the dispute
 * @param [deps] what writing the label takes: the runner, the log and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.log the log a failed write is reported to, on stderr
 * @param deps.repo `repo` is the tracker the row lives in
 * @returns whether the label was written by THIS call
 */
export function escalateDisputeToCeo(row: RowFacts, { run = gh, log = (line) => process.stderr.write(`${line}\n`), repo = REPO }: { run?: (args: string[]) => string; log?: (line: string) => void; repo?: string; } = {}): boolean {
  const review = row.openPrReview;
  const dispute = review?.dispute;
  if (!review || !dispute) return false;
  return labelDispute({ row, review, dispute }, { run, log, repo });
}

/** What writing the dispute's label takes: the runner, the log and the tracker. */
type LabelDeps = { run: (args: string[]) => string; log: (line: string) => void; repo: string };

/** Puts `ceo`'s answer label on the `disputed` row unless it has it. Answers whether this call wrote it; a failed write goes to the log of `deps`. */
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
 * ONE HELD ROW'S FACTS. `null` on any failed sub-lookup, for the reason `lookupHeldRows` gives.
 *
 * #2026: THE DELIVERY LOOKUP IS ONLY MADE FOR A ROW THAT WOULD OTHERWISE BE IN BUILD, and that is
 * behaviour rather than an optimisation to admire: a row already cleared by `Closes:`, by declaring no
 * path or by being a parent cannot be cleared HARDER, so asking would spend a GraphQL call on a question
 * whose answer changes nothing. The common case -- a session holding one row with an ordinary closing
 * pull request -- makes no extra call at all. #989 removed two calls per held row from this path for a
 * value nothing consumed; this adds one back only where it decides the verdict.
 */
function rowFactsFor(issueNumber: number, deps: { run?: (args: string[]) => string; repo?: string; } = {}): RowFacts | null {
  const closing = lookupClosingPrHealth(issueNumber, deps);
  if (closing === null) return null;
  const shape = lookupRowShape(issueNumber, deps);
  if (shape === null) return null;
  const facts: RowFacts = { number: issueNumber, declaresPaths: shape.declaresPaths, subIssues: shape.subIssues,
    // #2241: what `waitingOn` reads. An ABSENT `labels`/`blockedBy` reads as no wait, so a lookup that did
    // not carry them leaves the row in build -- fail closed, deliberately.
    body: shape.body, labels: shape.labels, blockedBy: shape.blockedBy,
    closingPr: closing === undefined ? undefined : { state: closing.state },
    // #2126: the NUMBER of the open pull request, kept at row level rather than inside `closingPr`, so the
    // two shapes `row-claim-own-pr-health-rule.test.ts` compares whole (`deliveringPr`) keep their exact
    // keys. Undefined whenever no pull request of this row's is open -- which includes every row in build.
    openPrNumber: openPrNumberOf(closing, undefined) };
  if (!isInBuild(facts)) return facts;
  const delivering = lookupDeliveringPr(issueNumber, deps);
  // A FAILED DELIVERY LOOKUP IS NOT INCONCLUSIVE -- IT LEAVES THE ROW IN BUILD, and this is the one place
  // #2026 departs from the "fail open, a failed lookup is INCONCLUSIVE" convention the three lookups above
  // share. THE REASON IS THE DIRECTION OF THE CLAUSE: those lookups establish that a row IS in build, so an
  // unanswerable one must not manufacture a refusal. This one can only ever CLEAR a row, and it is asked
  // ONLY of rows that are already in build -- so returning `null` here would convert every refusal B2 would
  // have made into silence the moment GraphQL hiccuped, and B2's teeth would depend on the network.
  // Falling through to "nobody declared a delivery" is exactly the answer this rule gave before #2026: a
  // new clause must not change the rule's behaviour under failure.
  //
  // FOUND BY FOUR REDS OUTSIDE THIS ROW'S REGION rather than reasoned out in advance:
  // `row-claim-session-eligibility.test.ts` routes every `api graphql` call to one
  // `closedByPullRequestsReferences` payload, so the new query read `undefined` and threw, and four tests
  // that assert a refusal went quiet. The fakes were right and the failure direction was wrong.
  if (delivering === null || delivering === undefined) return facts;
  return { ...facts, openPrNumber: openPrNumberOf(closing, delivering),
    deliveringPr: { state: delivering.state,
      proposesRegionPath: delivering.changedPaths.some(
        (path) => shape.declaredPaths.some((entry) => regionCovers(entry, path))) } };
}

/**
 * #2026: THE PULL REQUEST THAT DECLARED IT DELIVERS THIS ROW, with the paths it actually changes.
 *
 * Read off GitHub's own `CROSS_REFERENCED_EVENT` timeline rather than a search over pull request bodies:
 * the events are computed server-side the moment a body naming `#N` is written or edited, so there is no
 * search index to lag behind the edit the refusal just told somebody to make. The timeline is the
 * CANDIDATE set and nothing more -- most of it is unrelated -- and `deliveredRowsDeclaredBy` is the
 * filter. Probed live on #2000, 2026-09-23: 13 issue cross-references and four pull requests, of which
 * one (#2011) delivered the row and three (#2030, #2038, #2044) only mention it.
 *
 * `null` on a failed lookup, `undefined` when nothing declared a delivery -- "could not ask" and "nobody
 * declared one" are different states, the same distinction `lookupClosingPrHealth` draws.
 *
 *
 * @param issueNumber the row's issue number
 * @param [deps] the lookup's seams: the runner and the tracker
 * @param deps.run runs a `gh` command and returns what it printed
 * @param deps.repo `repo` is the tracker the row lives in
 */
export function lookupDeliveringPr(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): { number: number; state: "OPEN" | "MERGED" | "CLOSED"; changedPaths: string[]; } | undefined | null {
  return lookup(() => {
    // A cross-reference whose source is an ISSUE matches no inline fragment and arrives as `{}`, so the
    // number is what separates a pull request from one -- not a `__typename` this query need not ask for.
    const declaring = rows().crossReferencingPullsOf({ repo, number: issueNumber, run })
      .filter((source) => source.number !== undefined
        && deliveredRowsDeclaredBy(source.body ?? "").includes(issueNumber));
    if (declaring.length === 0) return undefined;
    // MOST RECENT (last) wins, the same reading `lookupClosingPrHealth` takes: a redone delivery declares
    // itself on a second pull request and the newest is the one that describes the tree now.
    const pr = declaring[declaring.length - 1];
    const number = (pr.number as number);
    return { number, state: (pr.state as any), changedPaths: rows().changedPathsOfPull({ repo, number, run }) };
  });
}

/**
 * #2026: THE ROWS A PULL REQUEST BODY DECLARES IT DELIVERS. A LINE OF ITS OWN, like every other body
 * field this repository parses -- so a row number cited in prose ("this is the shape #2000 hit") declares
 * nothing, which is the whole reason the field exists rather than reading cross-references directly.
 *
 * More than one row per line is taken (`Delivers: #2000, #2002`): one pull request can carry two rows'
 * commits, and a grammar that silently took only the first would clear one row and hold the other with
 * nothing to say why. `Delivers: none` yields no number and so declares nothing, which is what it says.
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

