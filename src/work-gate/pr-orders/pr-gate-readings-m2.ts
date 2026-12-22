/**
 * Split out of `src/work-gate/pr-orders/pr-gate-readings.ts` so every part stays within 500 lines (max-lines burndown, module 25 declarations).,Moved: DEAD_OWNER_FALLBACK, PrOwner, REVIEWER_DOOR, UNOWNED_PR_SESSION, capitalised, deadOwnerBasis, deadOwnerRowClause, greenStallReason, heldOnPurpose, isAutomationWriterPr, isChairmanAuthoredPr, isDependencyBotPr, namedOwnerRung, nobodyBasis, notConvincedBasis, notConvincedOrder, ownerOfPr, ownershipOf, settledChecksOf, settledVerdictOrder, stampWithholdsReady, standingOf, unownedOwnerRung, unreviewedConvincedOrder, unverifiedReadyOrder. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { newestPerName } from "../../newest-check-run.ts";
import { reviewerSeat, subjectMention, subjectRef } from "../../review-attribution.ts";
import { armabilityOf } from "../../pr-hold-state.ts";
import { holdsOn, isWaitingRed } from "../../red-pr.ts";
import { VERIFY_STATE } from "../../verify-stamp.ts";
import { DEPENDENCY_BOT_LOGIN } from "../../dependency-bot-login.ts";
import {
  AUTOMATION_WRITER_LOGIN, INSIDE, OUTSIDE, outsidePrompt, type ReviewTrust,
} from "../../review-trust.ts";
import { SESSION_PREFIX } from "../../project-vocabulary.ts";
import { labelsOf, sessionOf } from "../vocabulary.ts";
import { reviewStateOf, BLOCKING_REVIEW_STATES } from "../pr-state.ts";
import {
  checksSettledGreen, blockingChecks, type ReviewHeads, reviewerRoleFile,
} from "../../ticket-mode/reviewer-gate/verdict-orders.ts";
import { CHAIRMAN_LOGINS } from "../../review-trust.ts";
import { STALL_REASON, approvedAtHead, redOnlyBySupersededRun } from "./pr-gate-readings-m1.ts";

/**
 * The verdict door as an order must spell it (#3316): `~/reviewer/bin` is on no PATH, so the bare name was `command not found`. Not
 * imported from `wake.ts`, a far heavier module for one string; `reviewer-door-install.test.ts` pins both to the installer's default.
 */
const REVIEWER_DOOR = "$HOME/reviewer/bin/pr-review-verdict";

/**
 * The stall reason of a pull request whose blocking checks settled GREEN -- no longer held on purpose, not red, not conflicting, not hung. What
 * remains is the pull request's own state: a DRAFT its author is still writing, a review the gate waits on, an EJECTED head, or an UNARMED one;
 * with none of those it is PROGRESSING.
 * @param pr the pull request whose blocking checks settled green
 */
export function greenStallReason(pr: any): string {
  if (pr?.isDraft === true) return STALL_REASON.AWAITING_AUTHOR_DRAFT;
  if (BLOCKING_REVIEW_STATES.includes(reviewStateOf(pr).code)) return STALL_REASON.AWAITING_REVIEW;
  if (pr?.ejection) return STALL_REASON.EJECTED;
  return pr?.armed === false ? STALL_REASON.UNARMED : STALL_REASON.PROGRESSING;
}

/**
 * The clause after "and it" in a `conflicted` order: what the pull request is besides conflicting, from the facts that
 * DISTINGUISH the states #2950 fell between. Never claims a check state the payload did not carry.
 */
export function standingOf(pr: any, required: string[] | null) {
  const settled = settledChecksOf(pr, required);
  const checks = settled === true ? "green on every required check"
    : settled === false ? "red on a required check"
      : newestPerName(pr?.statusCheckRollup ?? []).length === 0
        ? "carrying NO CHECKS (a branch that conflicts with `main` gets no `pull_request` run, so none will start until it is rebased)"
        : "still running its checks";
  return `is ${pr?.isDraft === true ? "a DRAFT, " : ""}${checks} and NOT held`;
}

/**
 * THE SESSION OF LAST RESORT FOR A RED PULL REQUEST (#2941). It can act: it holds the publish order, the rulings
 * and the freeze, and it is the one reader that may re-lane a PR to somebody. `product-manager` could not -- it
 * does not fix code, so every order that fell back to it was a turn spent finding out whose the PR was.
 */
export const UNOWNED_PR_SESSION = "ceo";

/**
 * WHERE A RED PULL REQUEST GOES WHEN ITS OWNER'S SESSION NO LONGER EXISTS (#3078). `ownerOfPr`'s `label` rung never outranks, so a
 * label naming a released session kept addressing the order to a workspace that was not there: `route` refused it on every tick
 * (30 ticks, 63 minutes, three PRs) and the PR it blocked held other rows out of the pool. `product-manager`, because the way out
 * is process -- put the label of a session that can on the PR -- and its brief already covers that. It is NOT `UNOWNED_PR_SESSION`:
 * that rung answers a PR nobody could name, and `ceo` is told so; here the order names the dead owner.
 */
export const DEAD_OWNER_FALLBACK = "product-manager";

/** Who owns a pull request: the session or seat named for it, and the rung of `ownerOfPr`'s ladder that named it. */
type PrOwner = { session: string; source: "label" | "closing-row" | "branch-row" | "branch-name" | "stamp" | "dependency-bot" | "owner-gone" | "automation-writer" | "chairman-author" | "ceo"; };

/**
 * The follow-up a SETTLED verdict deserves, or `null` when it deserves none.
 *
 * A VERDICT IS NOT THE END OF THE WORK, AND READING IT AS ONE LEFT PULL REQUESTS ABANDONED. The gate used
 * to say `if (found.verdict !== null) continue;` -- a verdict existed, so it moved on WITHOUT EVER ASKING
 * WHAT IT SAID. Measured 2026-09-17, hours after the tick went live: #1640 and #1634 had been green,
 * reviewed and CONVINCED AT HEAD since 2026-09-14 and were still drafts, and the gate called that a quiet
 * org for three days. `agent-practices.md` says a product PR "is marked ready only when the reviewer
 * writes convinced"; nothing asked whether that had been ACTED ON.
 *
 * `draft-convinced-not-ready` GOES TO `product-manager`, whose brief names exactly this work: first
 * reader for "the queue and process ... promotions, claim reports, merge close-outs". The PR's author
 * cannot be read off the author field -- every PR here is opened by the shared `a11ign-ai-workers`
 * account -- and the gate performs that flip itself anyway, so its order is a fallback and a fallback
 * landing on the queue's first reader is defensible (#2001 deliberately left this one alone).
 * `verdict-not-convinced` no longer does: see `notConvincedOrder`.
 *
 * `draft-convinced-not-ready` IS THE ONE REVIEW CAUSE THAT STAYS DRAFT-ONLY (#2176): it is about flipping a
 * draft ready. A convinced verdict on a pull request that is already ready asks nothing of anybody -- UNLESS
 * it is only a comment (#2365), which `unreviewedConvincedOrder` asks about. `not-convinced` applies to both,
 * because rework is owed whatever state the pull request is in.
 */
export function settledVerdictOrder(pr: any, found: {
        verdict: string | null; by: string | null;
        byIsAuthor: boolean | null;
    }, heads: ReviewHeads, required: string[] | null = null, trust: ReviewTrust = INSIDE) {
  const { head8, key } = heads;
  if (found.verdict === "convinced" && pr.isDraft) {
    if (found.byIsAuthor === false && stampWithholdsReady(pr, required)) return unverifiedReadyOrder(pr, found, heads);
    return {
      session: "product-manager",
      cause: "draft-convinced-not-ready",
      subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
      discriminator: key,
      prompt: `Draft ${subjectMention(pr)} at \`${head8}\` is green and carries a CONVINCED verdict`
        + `${found.by ? ` from ${found.by}` : ""}, and is still a draft. Per agent-practices a product `
        + "PR is marked ready once the reviewer is convinced. Mark it ready for review, or say on the PR "
        + "why it must stay a draft -- an unexplained convinced draft is work nobody is finishing.",
      causeKey: `product-manager/draft-convinced-not-ready/pr-${subjectRef(pr.repoKey, pr.number)}/${key}`,
      // THE GATE ALREADY KNOWS THE ANSWER, SO IT DOES THIS ONE ITSELF (see `performActions`). Every
      // condition for a safe ready-flip has been checked by the time we are here: not red, still a
      // draft, checks SETTLED green, and a convinced verdict AT THIS HEAD. The order stays attached as
      // the FALLBACK -- if `gh pr ready` fails, `product-manager` is woken exactly as before.
      //
      // `byIsAuthor === false` AND NOT `!== true`, deliberately. `verdictAtHead` returns `null` when the
      // opener named nobody (#1244) and refuses to guess, and a self-signed or unattributed verdict is
      // the one case where a human should look. Automating the attributed case and waking on the rest
      // keeps `ceo`'s one-in-five spot-check pointed at the verdicts that can actually be wrong.
      ...(found.byIsAuthor === false ? { action: { kind: "ready", pr: Number(pr.number), ...(pr.repo === undefined ? {} : { repo: pr.repo }) } } : {}),
      // #3465: THE SAME CONDITION DECLARES THE ORDER RE-LANEABLE, and for the same reason: an attributed verdict by someone who is not the author is a
      // finishing act ANY session can carry out, so a `product-manager` busy past the bound (#3448) does not hold it. A self-signed or unattributed
      // verdict is the one a human should look at (above), and re-laning it to whichever engineer is idle would hand that look to the wrong reader.
      ...(found.byIsAuthor === false ? { mayRelane: true } : {}),
    };
  }
  if (found.verdict === "convinced") return unreviewedConvincedOrder(pr, found, heads, trust);
  if (found.verdict === "not-convinced") return heldOnPurpose(pr) ? null : notConvincedOrder(pr, found, heads);
  // Any other settled verdict -- `unrecognised`, or one the opener did not attribute -- is left alone:
  // re-prompting a reviewer who has already answered costs more than waiting for a human to look.
  return null;
}

/**
 * #3448: DOES THE VERIFY STAMP STILL WITHHOLD THE READY-FLIP? Only a RED stamp withholds it, and not when the project's own CI has already
 * said what verify would: every REQUIRED check settled green at the head this verdict stands for. A stamp is a worktree's reading, and the
 * gate reads it on the host that holds the author's worktree; a draft whose author works elsewhere is stamped RED ("no worktree ... is at
 * head") for ever, so the order to the author was an order nobody could obey. Measured 2026-10-04: #3406 sat green, approved and a draft
 * for hours behind `orchestrator`, whose seat was busy.
 *
 * THE LIST MUST HAVE BEEN READ (`required !== null`). `null` is "could not read", and `blockingChecks` then counts EVERY check, which is the
 * fail-open reading of a question this one answers the other way: green on checks nobody said were required is not green on the ones that
 * are. So an unread list leaves the stamp the rule, exactly as before. `settledChecksOf` is `null` for no required check on the head, or one
 * still running, and `false` for a red one, so each of those withholds. The rollup is the CURRENT head's by construction, so checks green
 * only at an older head never reach it.
 *
 * `pr-open` is unchanged: a pull request is still never OPENED ready without a green stamp.
 */
function stampWithholdsReady(pr: any, required: string[] | null) {
  if (pr.verifyStamp?.state !== VERIFY_STATE.RED) return false;
  return required === null || settledChecksOf(pr, required) !== true;
}

/**
 * `true` settled green, `false` settled red, `null` nothing settled (none, or still running) -- on the checks that can
 * hold the pull request. A red that exists only because a superseded run is cancelled while another still runs is
 * NOT red, exactly as in `failingChecksOrder`: the two must agree or `red` would name a pull request that order skips.
 */
export function settledChecksOf(pr: any, required: string[] | null): boolean | null {
  const onHead = newestPerName(pr?.statusCheckRollup ?? []);
  const blocking = blockingChecks(onHead, required);
  const settled = checksSettledGreen(blocking);
  return settled === false && redOnlyBySupersededRun(blocking, onHead) ? null : settled;
}

/**
 * #3215: THE READY-FLIP THE GATE WITHHOLDS, TOLD TO THE AUTHOR AND NOT TO `product-manager`. A pull request is marked ready only on a
 * green verify stamp for its head and body (`verify-stamp.ts`), and this is the draft that has everything else: settled green and a
 * convinced verdict at this head from somebody who is not its author. It carries NO `action`, so `performActions` has no `gh pr ready`
 * to run, and it is addressed to `ownerOfPr` because the fix -- `pnpm run verify` in their own worktree -- is theirs, and
 * `product-manager` holds no worktree to run it in.
 *
 * THE KEY NAMES THE PATCH AND NOT THE REASONS, so a tick that finds the same missing stamp builds a byte-identical order and the waker's
 * ledger delivers it ONCE, and a reason that changes between ticks (stale, then a failed step) does not wake the author again. A new
 * patch is new work and is told again. When the author verifies, the next tick's order is `settledVerdictOrder`'s own, with its action.
 *
 * `pr.verifyStamp` is stamped by the caller; ABSENT IS NOT RED, so a pull request nobody read, and a project with no verify script
 * (`no-verify`, stamped by name), keep the action they always had.
 */
function unverifiedReadyOrder(pr: any, found: { by: string | null; }, { head8, key }: ReviewHeads) {
  const owner = ownerOfPr(pr);
  const reasons = pr.verifyStamp.reasons.join("; ");
  return {
    session: owner.session,
    cause: "draft-convinced-not-ready",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: key,
    prompt: `Draft ${subjectMention(pr)} at \`${head8}\` is green and carries a CONVINCED verdict${found.by ? ` from ${found.by}` : ""}, and the gate `
      + `WILL NOT mark it ready: verify is not green for this head and body -- ${reasons}. Run \`pnpm run verify -- --draft-body=<the body file>\` in your `
      + "worktree, which stamps this head and this body; the next tick then marks it ready. A push or an edit of the body after the stamp makes it stale, "
      + `so the thing marked ready is the thing that was verified. ${ownershipOf(pr, owner.source, "verify")}`,
    causeKey: `${owner.session}/draft-convinced-not-ready/pr-${subjectRef(pr.repoKey, pr.number)}/${key}/no-green-stamp`,
  };
}

/**
 * Who `task` belongs to, and on whose authority -- `ownerOfPr`'s rungs in words. The `ceo` rung says nobody could
 * be named, because an owner order that does not say so reads as the owner's own work and gets done by the wrong hands.
 * @param pr the pull request whose owner these words name
 * @param source one of `ownerOfPr`'s sources
 * @param task "rebase" or "fix"
 */
export function ownershipOf(pr: any, source: string, task: string) {
  if (source === "ceo") {
    return `NOBODY COULD BE NAMED as its owner (${nobodyBasis(pr, "no session label, no live session holding a row it closes or its branch names, and none stamped its worktree")}). You are the last answer: re-lane it to the session that should ${task} it (\`${SESSION_PREFIX}<name>\` on the PR), or close it if it was abandoned.`;
  }
  if (source === "label") return `It carries your session label, so the ${task} is yours.`;
  if (source === "dependency-bot") return `A dependency bot opened it and no session works such a pull request, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  if (source === "owner-gone") return `${capitalised(deadOwnerBasis(pr))}, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  if (source === "automation-writer") return `The writer app opened it on an \`automation/\` branch and no session works such a pull request, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  if (source === "chairman-author") return `The chairman opened it and no session works it, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  return `The ${task} is yours: ${notConvincedBasis(pr, source)}.`;
}

export const capitalised = (clause: string) => clause.charAt(0).toUpperCase() + clause.slice(1);

/**
 * #2365: A CONVINCED VERDICT THAT IS ONLY A COMMENT, on a pull request that is not a draft.
 *
 * THE QUESTION `settledVerdictOrder` NEVER ASKED. It answered "is a draft convinced" and returned `null` for
 * a ready pull request, correctly for "flip it ready" -- so a verdict posted as a COMMENT with no review at
 * that head was invisible, and GitHub's `reviewDecision` stayed `REVIEW_REQUIRED` with nothing to say why.
 * Measured 2026-09-24 on #2337: `reviewer-2`'s *convinced (provisional)* at 14:02Z, `/reviews` empty, held
 * until somebody read it by hand. `ceo`'s ruling on #928: the reviewer's typo is not the remedy, the STATE is
 * a gate question. (The comment existed because `pr-review-verdict.sh` refused a malformed first line AFTER
 * `gh pr comment` had posted.)
 *
 * TO THE PARITY REVIEWER, NOT `product-manager`, and that is the difference from `pr-review-blocked`: that
 * order says "nobody has approved" for a SET; this one names a single comment and a remedy that is not a new
 * review round -- re-post it through `pr-review-verdict`.
 *
 * WHICH CAUSE WINS WHEN BOTH APPLY: a DRAFT is `draft-convinced-not-ready`'s, whose next act (flip it ready)
 * comes first, and this function returns `null` for one. Once flipped, the next tick asks this question.
 *
 * NOT HELD, and green (`draftOrder` has already required green): a held pull request is not merging BY
 * DECISION, so an approval nobody wants yet is no defect. Keyed on the AUTHORED head, so update-branch does
 * not re-fire it.
 */
function unreviewedConvincedOrder(pr: any, found: { verdict: string | null; by: string | null; byIsAuthor: boolean | null; }, heads: ReviewHeads, trust: ReviewTrust = INSIDE) {
  if (pr.isDraft) return null;
  if (!armabilityOf({ labels: labelsOf(pr) }).arm) return null;
  if (approvedAtHead(pr, heads.all ?? []) !== false) return null;
  const { head8, key } = heads;
  const session = reviewerSeat(pr);
  const authored = found.byIsAuthor === true
    ? " That comment is signed by the pull request's own author, so it is not a review of anything: "
      + "review the change first, and post the approval only if it stands."
    : "";
  // #1311: AN OUTSIDE PULL REQUEST IS NOT READ BY A REVIEWER WHO CAN POST. Its sandbox has no credentials and no network, so the approval is
  // posted by the gate from the verdict block the reviewer writes (`outsidePrompt`), and the instruction to post with the door is withheld.
  if (trust === OUTSIDE) return { session, cause: "verdict-comment-unreviewed", subject: `pr-${subjectRef(pr.repoKey, pr.number)}`, discriminator: key,
    prompt: outsidePrompt(pr, head8, reviewerRoleFile(pr)) + authored, causeKey: `${session}/verdict-comment-unreviewed/pr-${subjectRef(pr.repoKey, pr.number)}/${key}`, trust };
  return {
    session,
    cause: "verdict-comment-unreviewed",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: key,
    trust,
    prompt: `Ready ${subjectMention(pr)} at \`${head8}\` is green and carries a CONVINCED verdict`
      + `${found.by ? ` from ${found.by}` : ""} as a COMMENT, and no APPROVED review at that head -- `
      + "so GitHub's `reviewDecision` is not APPROVED and it cannot merge. The comment did not become a "
      + `review. Post the approving review with \`${REVIEWER_DOOR}\` at the CURRENT head; its first line `
      + `must begin "**Review of #${pr.number} at " or the script refuses (after any comment was posted). `
      + "This is not a new review round: if your verdict stands, re-post it; do not re-read the diff."
      + authored,
    causeKey: `${session}/verdict-comment-unreviewed/pr-${subjectRef(pr.repoKey, pr.number)}/${key}`,
  };
}

/**
 * The rework a REFUSED verdict deserves, addressed to whoever holds the pull request.
 *
 * THE GATE ALREADY HOLDS THE LABEL IT WAS ASKING SOMEBODY ELSE TO GO AND READ. This order used to name
 * `product-manager` unconditionally and then tell it to "route the rework to the session holding that
 * row" -- a lookup `sessionOf` performs here, for free, at the moment the order is built, with the whole
 * latency of a second session's turn spent on it. `failingChecksOrder` forty lines up has always done it
 * the other way, and for the same reason. Measured 2026-09-22: 108 UNDELIVERED `product-manager` orders
 * in 90 minutes, and the refusal on #1957 named a surviving mutant at a `file:line` -- there was nothing
 * in it to adjudicate (#2001).
 *
 * THE CAUSEKEY MOVES WITH THE SESSION, and that is the half of this worth a test. `causeKey` is the wake
 * ledger's dedupe key; a hard-coded `product-manager/` prefix in front of a session that now varies keys
 * two different sessions' orders to the same string, so the second one is swallowed as a repeat.
 *
 * THE DECISION SEAM IS KEPT RATHER THAN REMOVED, which is why the prompt branches instead of only the
 * address. Asking an author to "decide whether it stands" is asking them to adjudicate a refusal of their
 * own work; so with an owner, REWORK is the default and a DISPUTE is the escalation, and the escalation
 * goes back to `product-manager` exactly as before. With no `session:` label both the lookup and the
 * decision are genuinely `product-manager`'s, and that prompt is unchanged.
 */
function notConvincedOrder(pr: any, found: {
        verdict: string | null; by: string | null;
        byIsAuthor: boolean | null;
    }, { head8, key }: ReviewHeads) {
  const { session, source } = ownerOfPr(pr);
  const from = found.by ? ` from ${found.by}` : "";
  const verdict = `${subjectMention(pr)} at \`${head8}\` carries a NOT CONVINCED verdict${from}`;
  const prompt = source === "ceo"
    ? `${verdict} and NOBODY COULD BE NAMED as its owner (${nobodyBasis(pr, "no session label, no live session holding a row it closes, its branch names or stamped its worktree")}). You are the last answer: read the verdict, route the rework to the `
      + `session that should do it (\`${SESSION_PREFIX}<name>\` on the PR), or close the PR if the work was abandoned.`
    : `${verdict} and ${notConvincedBasis(pr, source)}, `
      + "so the rework is yours. Read the verdict, fix what it names on that branch and push. If "
      + "you believe the verdict is wrong, that is a DISPUTE rather than rework: say so on the PR and "
      + "product-manager decides.";
  return {
    session,
    cause: "verdict-not-convinced",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: key,
    prompt,
    causeKey: `${session}/verdict-not-convinced/pr-${subjectRef(pr.repoKey, pr.number)}/${key}`,
  };
}

/**
 * WHO A PULL REQUEST BELONGS TO, BY A TOTAL FUNCTION (#2941): every pull request has exactly one answer, and the
 * last rung is a session that can act. A NEW NAME on purpose -- `work-gate.ts`'s `ownerOf(row)` answers a
 * different question (who a ROW is routed to).
 *
 * THE ORDER, and each rung reads a fact somebody else put on the PR object (`withPrOwners`), so this is pure:
 *   1. `label`        its own `session:` label. Never outranked -- except by the label itself being DEAD (#3093): a PR whose
 *                     `session:` label names a session recorded as ENDED (`withEndedLabels` puts `labelEnded` on it) is read
 *                     as unlabelled, because an order to a seat that is gone is refused on every tick, for ever.
 *   2. `closing-row`  the live session holding the one row it closes (#2882).
 *   3. `branch-row`   the live session holding the row its branch suffix `agent/<slug>-<n>` names (#2928).
 *   4. `branch-name`  a live session the head ref itself names: `agent/<session>` or a `worker-<n>` token.
 *   5. `stamp`        the live session that stamped the worktree the branch is checked out in (`.a11y-owner`).
 *   6. `dependency-bot` a pull request a dependency bot opened (#4624). NO session claims, labels or stamps one, so rungs 1-5 are blind to it
 *                     by construction and it used to fall to rung 7 as "nobody could be named": #4470, #4471 and #4472, an hour after #4386
 *                     closed the same class for agent-org's own pull requests. Its owner is `ceo` (the seat that rules on a dependency bump
 *                     and holds the publish order), and the ladder SAYS so, which is what keeps it out of `owner-unresolved`.
 *   7. `owner-gone`   a pull request whose label names an ENDED session AND whose named rows nobody holds: all CLOSED (#4644), OPEN and UNCLAIMED (#4808), or
 *                     it names NO row at all (`Closes: none`, #5115).
 *                     Rungs 2-5 each need a LIVE session holding an OPEN claimed row, so all failed. a11ign#4626 (label `session:worker-4624`, row
 *                     #4624 closed while it stayed open), a11ign#4805 (label `session:worker-4804`, row #4804 back in `backlog` with no claim) and a11ign#5115
 *                     (label `session:worker-5109`, `Closes: none`) landed on the `ceo` rung as "nobody could be named" when somebody could: the owner is known, and gone.
 *                     `product-manager` owns it (`DEAD_OWNER_FALLBACK`): the way out is process -- reclaim the row, re-label the PR to a session that can
 *                     act, or close it -- and the ladder SAYS so, which keeps it out of `owner-unresolved`. `withClosingRowOwners` sets
 *                     `closingRowsClosed` / `closingRowsUnheld` / `closingRowsNone` ONLY on a PR carrying `labelEnded`, so a label that stands, a row held by a
 *                     live session, an unreadable (empty) rows list, or no label at all is unchanged.
 *   8. `automation-writer` a pull request the writer app (`octo-sts`) opened on an `automation/` branch (a11ign/agent-org#1239), with nothing above
 *                     naming a session. Its reader is `ceo`, the lane of every workflow the writer regenerates. Without this rung a11ign/a11ign#5210 and
 *                     #5283 (`automation/docs-pin-write`, no label) reached `ceo` and were recorded as `owner-unresolved` for an address that was right.
 *   9. `chairman-author` a pull request the chairman opened (agent-org#950), with nothing above naming a session. Not a pull request nobody could
 *                     name: its reader is `ceo`, who holds the chairman's pull requests and the outage briefs, and a11ign/a11ign#5041 (the chairman's own
 *                     outage mitigation, branch `agent/scheduler-search-mitigation`, no label) reached rung 9 and was recorded as `owner-unresolved`, the
 *                     seventh time, for an address that was right. A label naming an ENDED session does not stop it: `ceo` is the chairman's reader
 *                     either way. Only `CHAIRMAN_LOGINS` -- never another person, never the worker account, so an unlabelled agent PR still falls to 10.
 *  10. `ceo`          nobody could be named. Never `product-manager` for a PR with no dead owner to name.
 * "Live" in rungs 2-5 is the same test #2912 made: the session still HOLDS A CLAIM on an open row. `isLiveSession`
 * is not asked, so a live session holding NO claim is answered by `ceo`, which can act.
 */
export function ownerOfPr(pr: any): PrOwner {
  return namedOwnerRung(pr) ?? unownedOwnerRung(pr) ?? { session: UNOWNED_PR_SESSION, source: "ceo" };
}

/**
 * The rungs of the ladder that name a session ON the pull request, in order: the `label` it carries, then the `rowOwner`, `branchOwner` or
 * `stampOwner` a live session left on it. Returns `undefined` when no rung names one, so the caller falls through to the rungs that say nobody.
 * @param pr the pull request whose owner is being named
 */
function namedOwnerRung(pr: any): PrOwner | undefined {
  const label = sessionOf(pr);
  if (label && !pr?.labelEnded) return { session: label, source: "label" };
  if (pr?.rowOwner) return { session: pr.rowOwner.session, source: pr.rowOwner.source === "branch" ? "branch-row" : "closing-row" };
  if (pr?.branchOwner) return { session: pr.branchOwner.session, source: "branch-name" };
  if (pr?.stampOwner) return { session: pr.stampOwner.session, source: "stamp" };
  return undefined;
}

/**
 * The rungs of the ladder that say NOBODY owns the pull request, and why: a dependency bot opened it, its closing rows are gone, the writer app
 * opened it on an `automation/` branch, or the chairman opened it. Returns `undefined` when no rung applies, so the caller falls through to `ceo`.
 * @param pr the pull request that no rung above could name an owner for
 */
function unownedOwnerRung(pr: any): PrOwner | undefined {
  if (isDependencyBotPr(pr)) return { session: UNOWNED_PR_SESSION, source: "dependency-bot" };
  if (pr?.closingRowsClosed || pr?.closingRowsUnheld || pr?.closingRowsNone) return { session: DEAD_OWNER_FALLBACK, source: "owner-gone" };
  if (isAutomationWriterPr(pr)) return { session: UNOWNED_PR_SESSION, source: "automation-writer" };
  if (isChairmanAuthoredPr(pr)) return { session: UNOWNED_PR_SESSION, source: "chairman-author" };
  return undefined;
}

/**
 * Whether the chairman opened `pr` (agent-org#950). A chairman's pull request is no session's work, so no claim, label or stamp names one; `ceo` is
 * its reader, and `ownerOfPr` says so rather than reaching its last rung by falling off the ladder. An exact login, as every other read of
 * `CHAIRMAN_LOGINS` is: it names one person's account, never "any human" and never the shared worker account.
 */
export function isChairmanAuthoredPr(pr: any): boolean {
  return CHAIRMAN_LOGINS.includes(String(pr?.author?.login ?? ""));
}

/**
 * Whether the writer app opened `pr` on an `automation/` branch (a11ign/agent-org#1239). No session claims, labels or stamps one, so the
 * ladder names `ceo` for it rather than falling to "nobody could be named": `ceo` is the lane of every workflow the writer regenerates.
 * Both halves are required: a worker-authored pull request on an `automation/` branch, or the writer's on any other branch, is not this rung's.
 */
export function isAutomationWriterPr(pr: any): boolean {
  return AUTOMATION_WRITER_LOGIN.test(String(pr?.author?.login ?? "")) && String(pr?.headRefName ?? "").startsWith("automation/");
}

/** Whether a bot that updates dependencies opened `pr`. No session works such a pull request, so no claim, label or branch can name one. */
export function isDependencyBotPr(pr: any): boolean {
  return DEPENDENCY_BOT_LOGIN.test(String(pr?.author?.login ?? ""));
}

/**
 * WHY NOBODY COULD BE NAMED, in the words of the `ceo` rung (#3093). A label that names an ENDED session is not "no session
 * label": saying so would send `ceo` looking for a label that is on the PR, and hide that the fix is to replace it.
 * @param pr the pull request whose owner could not be named
 * @param unlabelled the clause for a PR that carries no label at all
 */
export function nobodyBasis(pr: any, unlabelled: string) {
  if (!pr?.labelEnded) return unlabelled;
  return `its \`${SESSION_PREFIX}\` label names \`${sessionOf(pr)}\`, which has ENDED (absent from herdr, and a teardown recorded its ending), `
    + "and no live session holds a row it closes, its branch names or stamped its worktree";
}

/**
 * Why the NOT CONVINCED rework is this session's, in the clause `notConvincedOrder` splices in.
 * @param pr the pull request whose rework is this session's
 * @param source one of `ownerOfPr`'s sources but `ceo`
 */
function notConvincedBasis(pr: any, source: string) {
  if (source === "label") return "it carries your session label";
  if (source === "closing-row") return `the row it closes (#${pr?.rowOwner?.row}) is held by you`;
  if (source === "branch-row") return `its branch \`${pr.headRefName}\` was claimed for row #${pr?.rowOwner?.row}, which is held by you`;
  if (source === "branch-name") return `its branch \`${pr.headRefName}\` names you`;
  if (source === "dependency-bot") return "a dependency bot opened it and no session works such a pull request";
  if (source === "owner-gone") return deadOwnerBasis(pr);
  if (source === "automation-writer") return "the writer app opened it on an `automation/` branch and no session works such a pull request";
  if (source === "chairman-author") return "the chairman opened it and no session works it";
  return `the worktree its branch \`${pr.headRefName}\` is checked out in was stamped by you`;
}

/**
 * The `owner-gone` basis in words, lower-case so a sentence can splice it in. A PR with no `session:` label (#5201) carries no label to name, so it says
 * so, and names the row it closes or its branch names. A PR whose label names an ENDED session says that, as it always did.
 */
export function deadOwnerBasis(pr: any) {
  if (!sessionOf(pr)) return `it carries no \`${SESSION_PREFIX}\` label, and ${deadOwnerRowClause(pr)}`;
  return `its \`${SESSION_PREFIX}\` label names \`${sessionOf(pr)}\`, which has ENDED, and ${deadOwnerRowClause(pr)}`;
}

/**
 * WHAT STATE THE DEAD OWNER'S ROW IS IN, in the clause every `owner-gone` sentence splices in (#4808). The rung answers three shapes and "the row it closed
 * is closed" is true of one: a row the owner left OPEN and back in the queue is not closed, and saying so would send the reader to a row that is not there.
 * A PR that closes no row at all (#5115) says so, rather than pointing at a row it never named. `closingRowsClosed` keeps its words, so a PR flagged before
 * #4808 reads as it did.
 */
function deadOwnerRowClause(pr: any) {
  if (pr?.closingRowsNone) return "it closes no row";
  if (!sessionOf(pr)) return pr?.closingRowsClosed ? "the row it names is closed" : "the row it names is open and no session holds it";
  return pr?.closingRowsClosed ? "the row it closed is closed" : "the row it closes is open and no session holds it";
}

/**
 * agent-org#1466: A PULL REQUEST HELD ON A DECLARED WAIT IS NOT ORDERED TO REWORK A NOT CONVINCED VERDICT, FOR AS LONG AS THE WAIT STANDS. a11ign#5496 carried
 * `hold:orchestrator` and `Waiting-for: closed a11ign/agent-org#1426`, and its reviewer had returned NOT CONVINCED at the head. The rework order was re-issued every
 * tick until `MAX_DELIVERIES` escalated it to `ceo`, for a wait the tick already read. The same two keys as {@link redOnlyFromAHold} and {@link redWhileWaiting}, with
 * no red needed: a `hold:*` label on the PR (whoever placed it), or an open edge at the head the wait was recorded at (`isWaitingRed`). The order returns when the
 * label comes off, the edge closes, or a new head is pushed, because each of those leaves nothing that holds it here.
 */
function heldOnPurpose(pr: any) {
  return holdsOn(pr).length > 0 || isWaitingRed(pr);
}
