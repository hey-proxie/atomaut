/**
 * The orders a reviewer's verdict on a pull request gives: the draft that is convinced but not ready, the comment that is a convinced verdict
 * but not an approval, the refused rework, and the verdict that is withheld on purpose.
 */
import { holdsOn, isWaitingRed } from "../../../pulls/red-pr.ts";
import { armabilityOf } from "../../../pulls/pr-hold-state.ts";
import { labelsOf } from "../../vocabulary.ts";
import { subjectRef, subjectMention, reviewerSeat } from "../../../review/review-attribution.ts";
import { VERIFY_STATE } from "../../../specs/verify-stamp.ts";
import { INSIDE, OUTSIDE, outsidePrompt, type ReviewTrust } from "../../../review/review-trust.ts";
import { SESSION_PREFIX } from "../../../project/project-vocabulary.ts";
import { reviewerRoleFile } from "../../../ticket-mode/reviewer-gate/verdict-orders.ts";
import type { ReviewHeads } from "../../../ticket-mode/reviewer-gate/verdict-orders.types.ts";
import { settledChecksOf } from "./pr-check-readings.ts";
import { nobodyBasis, notConvincedBasis, ownerOfPr, ownershipOf, type PrOwner } from "./pr-owner-ladder.ts";

type VerdictFound = { verdict: string | null; by: string | null; byIsAuthor: boolean | null; };

type VerdictOrderInput = { pr: any; found: VerdictFound; heads: ReviewHeads; required?: string[] | null; trust?: ReviewTrust; };

type SettledVerdictArgs = [pr: any, found: VerdictFound, heads: ReviewHeads, required?: string[] | null, trust?: ReviewTrust];

type UnreviewedInput = { pr: any; found: VerdictFound; heads: ReviewHeads; trust?: ReviewTrust; };

/**
 * The verdict door as an order must spell it (#3316): `~/reviewer/bin` is on no PATH, so the bare name was `command not found`. Not
 * imported from `wake.ts`, a far heavier module for one string; `reviewer-door-install.test.ts` pins both to the installer's default.
 */
const REVIEWER_DOOR = "$HOME/reviewer/bin/pr-review-verdict";

/**
 * HEY-305: {@link verdictOrder} of the same `args`, but for a convinced draft that a `hold:` label keeps a draft.
 */
export function settledVerdictOrder(...args: SettledVerdictArgs) {
  const [pr, found, heads, required, trust] = args;
  return found.verdict === "convinced" && pr.isDraft && holdsOn(pr).length > 0 ? heldDraftOrder(pr, heads.key) : verdictOrder({ pr, found, heads, required, trust });
}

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
 * because rework is owed whatever state the pull request is in. The gate performs this ready-flip itself, since every condition for it has been checked by the time it is built, and the order stays as the fallback if `gh pr ready` fails. A verdict nobody attributed, or one signed by the pull request's author, is left for a human to look at. An attributed verdict by someone other than the author can be finished by any session, so a busy `product-manager` does not hold it. Any other settled verdict is left alone, because re-prompting a reviewer who has already answered costs more than waiting for a human.
 * @param args the verdict's inputs
 * @param args.pr the pull request the verdict is about
 * @param args.found the verdict found on it, who gave it, and whether the author did
 * @param args.heads the head the verdict stands for, and its key
 * @param args.required the required check names, or null when unread
 * @param args.trust whether the reviewer is inside the org or outside it
 */
function verdictOrder({ pr, found, heads, required = null, trust = INSIDE }: VerdictOrderInput) {
  if (found.verdict === "convinced" && pr.isDraft) {
    if (found.byIsAuthor === false && stampWithholdsReady(pr, required)) return unverifiedReadyOrder(pr, found, heads);
    return draftVerdictOrder(pr, found, heads);
  }
  if (found.verdict === "convinced") return unreviewedConvincedOrder({ pr, found, heads, trust });
  if (found.verdict === "not-convinced") return heldOnPurpose(pr) ? null : notConvincedOrder(pr, found, heads);
  return null;
}

function draftVerdictOrder(pr: any, found: VerdictFound, heads: ReviewHeads) {
  return {
    session: "product-manager",
    cause: "draft-convinced-not-ready",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: heads.key,
    prompt: convincedDraftPrompt(pr, heads.head8, found.by),
    causeKey: `product-manager/draft-convinced-not-ready/pr-${subjectRef(pr.repoKey, pr.number)}/${heads.key}`,
    ...(found.byIsAuthor === false ? { action: { kind: "ready", pr: Number(pr.number), ...(pr.repo === undefined ? {} : { repo: pr.repo }) } } : {}),
    ...(found.byIsAuthor === false ? { mayRelane: true } : {}),
  };
}

function convincedDraftPrompt(pr: any, head8: string, by: string | null): string {
  return `Draft ${subjectMention(pr)} at \`${head8}\` is green and carries a CONVINCED verdict`
    + `${by ? ` from ${by}` : ""}, and is still a draft. Per agent-practices a product `
    + "PR is marked ready once the reviewer is convinced. Mark it ready for review, or say on the PR "
    + "why it must stay a draft -- an unexplained convinced draft is work nobody is finishing.";
}

/** HEY-305: the convinced draft `pr` carries a `hold:` label, so it is a draft on purpose. `performActions` says who holds it and delivers nothing. `key` is the verdict's. */
function heldDraftOrder(pr: any, key: string) {
  const holders = holdsOn(pr);
  const subject = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  return { session: "product-manager", cause: "draft-convinced-not-ready", subject, discriminator: key, prompt: "",
    causeKey: `product-manager/draft-convinced-not-ready/${subject}/${key}/held`, action: { kind: "ready", pr: Number(pr.number), holders, ...(pr.repo === undefined ? {} : { repo: pr.repo }) } };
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
 * @param pr the pull request whose stamp is read
 * @param required the required check names, or null when unread
 */
function stampWithholdsReady(pr: any, required: string[] | null) {
  if (pr.verifyStamp?.state !== VERIFY_STATE.RED) return false;
  return required === null || settledChecksOf(pr, required) !== true;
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
 * @param pr the pull request whose stamp is read
 * @param found the verdict found on it
 * @param found.by who gave the verdict, or null
 * @param heads the head the verdict stands for
 * @param heads.head8 the head's first eight characters
 * @param heads.key the verdict's key
 */
function unverifiedReadyOrder(pr: any, found: { by: string | null; }, { head8, key }: ReviewHeads) {
  const owner = ownerOfPr(pr);
  return {
    session: owner.session,
    cause: "draft-convinced-not-ready",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: key,
    prompt: unverifiedReadyPrompt({ pr, by: found.by, head8, reasons: pr.verifyStamp.reasons.join("; "), ownership: ownershipOf(pr, owner.source, "verify") }),
    causeKey: `${owner.session}/draft-convinced-not-ready/pr-${subjectRef(pr.repoKey, pr.number)}/${key}/no-green-stamp`,
  };
}

function unverifiedReadyPrompt({ pr, by, head8, reasons, ownership }: { pr: any; by: string | null; head8: string; reasons: string; ownership: string; }): string {
  return `Draft ${subjectMention(pr)} at \`${head8}\` is green and carries a CONVINCED verdict${by ? ` from ${by}` : ""}, and the gate `
    + `WILL NOT mark it ready: verify is not green for this head and body -- ${reasons}. Run \`pnpm run verify -- --draft-body=<the body file>\` in your `
    + "worktree, which stamps this head and this body; the next tick then marks it ready. A push or an edit of the body after the stamp makes it stale, "
    + `so the thing marked ready is the thing that was verified. ${ownership}`;
}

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
 * not re-fire it. An outside pull request's reviewer has no credentials or network, so the gate posts the approval itself from the verdict block the reviewer writes, and the reviewer is not told to post it.
 * @param args the verdict's inputs
 * @param args.pr the pull request with the comment
 * @param args.found the verdict found on it, who gave it, and whether the author did
 * @param args.heads the head the verdict stands for
 * @param args.trust whether the reviewer is inside the org or outside it
 */
function unreviewedConvincedOrder({ pr, found, heads, trust = INSIDE }: UnreviewedInput) {
  if (!awaitingApprovalAt(pr, heads)) return null;
  const session = reviewerSeat(pr);
  const authored = authoredNote(found);
  if (trust === OUTSIDE) return outsideUnreviewedOrder({ pr, heads, session, authored, trust });
  return insideUnreviewedOrder({ pr, found, heads, session, authored, trust });
}

function awaitingApprovalAt(pr: any, heads: ReviewHeads): boolean {
  return !pr.isDraft && armabilityOf({ labels: labelsOf(pr) }).arm && approvedAtHead(pr, heads.all ?? []) === false;
}

function authoredNote(found: VerdictFound): string {
  return found.byIsAuthor === true
    ? " That comment is signed by the pull request's own author, so it is not a review of anything: "
      + "review the change first, and post the approval only if it stands."
    : "";
}

function outsideUnreviewedOrder({ pr, heads, session, authored, trust }: { pr: any; heads: ReviewHeads; session: string; authored: string; trust: ReviewTrust; }) {
  return { session, cause: "verdict-comment-unreviewed", subject: `pr-${subjectRef(pr.repoKey, pr.number)}`, discriminator: heads.key,
    prompt: outsidePrompt(pr, heads.head8, reviewerRoleFile(pr)) + authored, causeKey: `${session}/verdict-comment-unreviewed/pr-${subjectRef(pr.repoKey, pr.number)}/${heads.key}`, trust };
}

function insideUnreviewedOrder({ pr, found, heads, session, authored, trust }: { pr: any; found: VerdictFound; heads: ReviewHeads; session: string; authored: string; trust: ReviewTrust; }) {
  return {
    session,
    cause: "verdict-comment-unreviewed",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: heads.key,
    trust,
    prompt: unreviewedInsidePrompt({ pr, found, head8: heads.head8 }) + authored,
    causeKey: `${session}/verdict-comment-unreviewed/pr-${subjectRef(pr.repoKey, pr.number)}/${heads.key}`,
  };
}

function unreviewedInsidePrompt({ pr, found, head8 }: { pr: any; found: VerdictFound; head8: string; }): string {
  return `Ready ${subjectMention(pr)} at \`${head8}\` is green and carries a CONVINCED verdict`
    + `${found.by ? ` from ${found.by}` : ""} as a COMMENT, and no APPROVED review at that head -- `
    + "so GitHub's `reviewDecision` is not APPROVED and it cannot merge. The comment did not become a "
    + `review. Post the approving review with \`${REVIEWER_DOOR}\` at the CURRENT head; its first line `
    + `must begin "**Review of #${pr.number} at " or the script refuses (after any comment was posted). `
    + "This is not a new review round: if your verdict stands, re-post it; do not re-read the diff.";
}

/**
 * Whether a review APPROVED this pull request at the head a verdict may sit at: `true`, `false`, or `null`
 * when the payload never carried `reviews` -- unread, which is NOT "no review" (`readPrs`'s rule, #1286: a
 * missing field never becomes an order). `reviewDecision` IS NOT READ HERE, deliberately (reviewer-2 on #2388):
 * it is PULL-REQUEST-WIDE, and `main` keeps an approval posted at an older head, so it can say APPROVED while
 * nothing approves THIS one -- `reviewStateOf` documents that it is no statement about the head. Reading it
 * as an answer would silence the order for exactly a stale approval, so the answer comes from the reviews'
 * own commit oids. (`pr-review-blocked` keeps reading the field; the two ask different questions.)
 *
 * ANY head with the same patch counts, not only the current one: an approval at an earlier head is the same
 * work as the head after an update-branch or a rebase, exactly as `verdictAmong` treats a verdict (#3045).
 * @param pr the pull request, with its reviews
 * @param heads the heads a verdict may stand at
 */
export function approvedAtHead(pr: any, heads: string[]): boolean | null {
  if (!Array.isArray(pr.reviews)) return null;
  return pr.reviews.some((r: any) =>
    r?.state === "APPROVED" && heads.includes(String(r?.commit?.oid ?? "")));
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
 * @param pr the pull request the verdict is on
 * @param found the verdict found on it
 * @param found.verdict the verdict's word, such as not-convinced
 * @param found.by who gave the verdict, or null
 * @param found.byIsAuthor whether the author gave it, or null when unknown
 * @param heads the head the verdict stands for
 * @param heads.head8 the head's first eight characters
 * @param heads.key the verdict's key
 */
function notConvincedOrder(pr: any, found: VerdictFound, { head8, key }: ReviewHeads) {
  const { session, source } = ownerOfPr(pr);
  return {
    session,
    cause: "verdict-not-convinced",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: key,
    prompt: notConvincedPrompt({ pr, found, head8, source }),
    causeKey: `${session}/verdict-not-convinced/pr-${subjectRef(pr.repoKey, pr.number)}/${key}`,
  };
}

function notConvincedPrompt({ pr, found, head8, source }: { pr: any; found: VerdictFound; head8: string; source: PrOwner["source"]; }): string {
  const from = found.by ? ` from ${found.by}` : "";
  const verdict = `${subjectMention(pr)} at \`${head8}\` carries a NOT CONVINCED verdict${from}`;
  return source === "ceo"
    ? `${verdict} and NOBODY COULD BE NAMED as its owner (${nobodyBasis(pr, "no session label, no live session holding a row it closes, its branch names or stamped its worktree")}). You are the last answer: read the verdict, route the rework to the `
      + `session that should do it (\`${SESSION_PREFIX}<name>\` on the PR), or close the PR if the work was abandoned.`
    : `${verdict} and ${notConvincedBasis(pr, source)}, `
      + "so the rework is yours. Read the verdict, fix what it names on that branch and push. If "
      + "you believe the verdict is wrong, that is a DISPUTE rather than rework: say so on the PR and "
      + "product-manager decides.";
}

/**
 * agent-org#1466: A PULL REQUEST HELD ON A DECLARED WAIT IS NOT ORDERED TO REWORK A NOT CONVINCED VERDICT, FOR AS LONG AS THE WAIT STANDS. a11ign#5496 carried
 * `hold:orchestrator` and `Waiting-for: closed a11ign/agent-org#1426`, and its reviewer had returned NOT CONVINCED at the head. The rework order was re-issued every
 * tick until `MAX_DELIVERIES` escalated it to `ceo`, for a wait the tick already read. The same two keys as {@link redOnlyFromAHold} and {@link redWhileWaiting}, with
 * no red needed: a `hold:*` label on the PR (whoever placed it), or an open edge at the head the wait was recorded at (`isWaitingRed`). The order returns when the
 * label comes off, the edge closes, or a new head is pushed, because each of those leaves nothing that holds it here.
 * @param pr the pull request whose holds and waits are read
 */
function heldOnPurpose(pr: any) {
  return holdsOn(pr).length > 0 || isWaitingRed(pr);
}
