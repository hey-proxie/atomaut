/**
 * Split out of `src/work-gate/pr-orders/pr-gate-readings.ts` so every part stays within 500 lines (max-lines burndown, module 33 declarations).,Moved: CHECK_RUNNING_TOO_LONG_MINUTES, CONFLICTING_RED_SENTENCE, HOLD_RED_JOBS, MS_PER_MINUTE, PR_OWNER_ROUTING_FLAG, REASON_SENTENCE, ROW_REVIEW_SKILL_FLAG, RUNNING_STATUSES, RefusalsShadow, SAME_HEAD_REFAIL_FLAG, STALL_REASONS_WITHOUT_A_CAUSE, anyGreenDraft, deadOwnerPrompt, failingChecksPrompt, failingRunStartedAt, firstRefusalOf, hungCheckOf, hungSentence, isExternalPull, liftedNote, ownershipSentence, prHeadOf, redWhileWaiting, refusalDetail, reviewBlockedSetOrder, sameHeadRefailSentence, seenKeyOf, stallOrderOf, stallReasonOf, stalledPrOrders, treeWideGuardVerdict, unownedSentence, verdictWords. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { newestPerName } from "../../newest-check-run.ts";
import { subjectMention, subjectRef } from "../../review-attribution.ts";
import { armabilityOf } from "../../pr-hold-state.ts";
import { isWaitingRed } from "../../red-pr.ts";
import { type DeliberateRefusal } from "../../deliberate-refusal.ts";
import { ORG_LOGINS } from "../../messaging/sources/readers.ts";
import type { OrgSideVerdict } from "../../acceptance-commands.ts";
import { SESSION_PREFIX } from "../../project-vocabulary.ts";
import { labelsOf } from "../vocabulary.ts";
import { conflictStateOf, CONFLICT_STATE } from "../pr-state.ts";
import { awaitingEvidence } from "../causes/pr-reviews.ts";
import {
  checksSettledGreen, blockingChecks,
} from "../../ticket-mode/reviewer-gate/verdict-orders.ts";
import {
  CAUSE_OF_STALL, STALL_REASON, baseMovedSentence, conflictOrder, ejectedSentence, reviewGateOf,
} from "./pr-gate-readings-m1.ts";
import {
  capitalised, deadOwnerBasis, greenStallReason, nobodyBasis, ownerOfPr, ownershipOf,
  settledChecksOf, standingOf,
} from "./pr-gate-readings-m2.ts";

export function anyGreenDraft(prs: any[]) {
  return prs.some((pr) => pr?.isDraft === true && checksSettledGreen(newestPerName(pr?.statusCheckRollup ?? [])) === true);
}

/**
 * #3120: how long a blocking check may run before it is not `progressing`. MEASURED 2026-10-03 from `gh run list --workflow ci
 * --status completed --limit 300` on the project's own repository: of 193 success-or-failure runs the median was 7 min, p95 8, MAX 12; agent-org's
 * 67 were 2 min median, 3 max. 60 is five times the longest `ci` run in either repository, and is `ceo`'s own figure (#3120).
 */
export const CHECK_RUNNING_TOO_LONG_MINUTES = 60;

const RUNNING_STATUSES = Object.freeze(["IN_PROGRESS", "QUEUED"]);

/**
 * The `stallReasonOf` answers that have NO dedicated cause already reaching the owner, and so the only ones `decide`
 * sends. `red` has `pr-checks-failing` (to `ownerOfPr`), `awaiting-review` has `pr-review-blocked`, `unarmed` has
 * `pr-green-unarmed` (deliberately to `product-manager`, #1969) and a green draft has `draft-awaiting-verdict`; a second
 * order for each would wake one session twice about one fact. `conflicted` had a cause and no way to reach a draft or a
 * pull request with no checks, which is what #2968 closes. `ejected` (#3019) is a red the PR's own checks never showed --
 * the `merge_group` run failed -- so `pr-checks-failing`'s population (settled red ON THE HEAD) cannot contain it, and
 * the only other order about it was `pr-green-unarmed`'s wrong one, which it now leaves. `hung-check` (#3120) is a check that is
 * neither red nor green, so `pr-checks-failing`'s population (settled red) cannot contain it either.
 */
export const STALL_REASONS_WITHOUT_A_CAUSE = Object.freeze([STALL_REASON.CONFLICTED, STALL_REASON.EJECTED, STALL_REASON.HUNG_CHECK]);

/** What each non-conflict stall means, in the one sentence an owner needs. */
const REASON_SENTENCE = Object.freeze({
  [STALL_REASON.RED]: "a required check has settled RED on its head and nothing is fixing it.",
  [STALL_REASON.AWAITING_REVIEW]: "it is green and ready, and GitHub's `reviewDecision` is holding it for a review nobody has posted or a refusal nothing has answered.",
  [STALL_REASON.AWAITING_AUTHOR_DRAFT]: "it is green and still a DRAFT, so it can merge only after its author marks it ready.",
  [STALL_REASON.UNARMED]: "it is green, ready and NOT held, and nothing has armed it.",
});

/**
 * PURE. #2968: the orders for every stalled pull request among `prs`, ascending by number. `reasons` narrows which
 * stall reasons are SENT (`STALL_REASONS_WITHOUT_A_CAUSE` is what `decide` passes); the default is all of them.
 */
export function stalledPrOrders(prs: any[], { required = null, reasons = null, nowMs = Date.now() }: { required?: string[] | null; reasons?: readonly string[] | null; nowMs?: number; } = {}) {
  return (prs ?? [])
    .filter((pr) => pr && Number.isFinite(Number(pr.number)))
    .filter((pr) => reasons === null || reasons.includes(stallReasonOf(pr, required, nowMs)))
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map((pr) => stallOrderOf(pr, required, nowMs))
    .filter((order) => order !== null);
}

/**
 * PURE. #2968: ONE ORDER FOR A STALLED PULL REQUEST, ADDRESSED TO `ownerOfPr(pr).session` -- never `product-manager`, and
 * `null` for `progressing` and `held-on-purpose`, which are not stalls.
 *
 * `conflicted` KEEPS #2209's text and its key (`<owner>/pr-merge-conflict/pr-<n>/<head8>`), so an order already
 * delivered is not sent twice; what changes is the POPULATION (a draft, and a pull request with no checks, now reach
 * their owner) and the unlabelled fallback (`ownerOfPr`'s `ceo`, not `product-manager`, #2941). The other reasons are
 * keyed on the reason and never the head: a push that did not clear a stall must not re-wake the owner.
 *
 * `hung-check` (#3120) is keyed on the check's `startedAt`, like an ejection on `removedAt`: a re-run keeps the head and is a new start,
 * so the same head hanging twice is two orders, and the same hang on a later tick is one.
 */
export function stallOrderOf(pr: any, required: string[] | null = null, nowMs: number = Date.now()): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; } | null {
  const reason = stallReasonOf(pr, required, nowMs);
  const cause = (CAUSE_OF_STALL as Record<string, string>)[reason];
  if (!cause) return null;
  const owner = ownerOfPr(pr);
  if (reason === STALL_REASON.CONFLICTED) {
    return conflictOrder(pr, { session: owner.session, standing: standingOf(pr, required), ownership: ownershipOf(pr, owner.source, "rebase") });
  }
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const hung = reason === STALL_REASON.HUNG_CHECK ? hungCheckOf(pr, required, nowMs) : null;
  const sentence = hung ? hungSentence(hung) : reason === STALL_REASON.EJECTED ? ejectedSentence(pr.ejection) : (REASON_SENTENCE as Record<string, string>)[reason];
  return {
    session: owner.session,
    cause,
    subject: ref,
    discriminator: reason,
    prompt: `${subjectMention(pr)} is STALLED: ${sentence} ${ownershipOf(pr, owner.source, "fix")}`,
    // An ejection is KEYED ON WHEN IT HAPPENED: a push that fails the queue again is a new fact and must wake the owner
    // again, while the same unanswered ejection stays one order. A hung check is keyed on when IT STARTED, for the same reason.
    // The other reasons are keyed on the reason alone.
    causeKey: `${owner.session}/${cause}/${ref}/${reason}${reason === STALL_REASON.EJECTED ? `/${pr.ejection?.removedAt ?? ""}` : ""}${hung ? `/${hung.startedAt}` : ""}`,
  };
}

/**
 * #2968: THE REASON A PULL REQUEST IS NOT MERGING, as a TOTAL classifier -- every open pull request gets exactly one
 * of eight answers, and there is no "other".
 *
 * WHY IT EXISTS. #2950 sat a DRAFT, `DIRTY`, with an EMPTY `statusCheckRollup` for 7.5 hours and no order of any kind
 * reached its owner: the conflict order was fed by `greenUnheldPrs` ("not a draft, settled GREEN"), and a branch that
 * conflicts gets no `pull_request` run, so the one state a conflict produces was the one state that population could
 * not see. The red order needs red, the review order needs green, `pr-green-unarmed` needs green. THE CLASS is a
 * pull request that cannot merge for any reason but red having no owner signal, so the question is asked of EVERY
 * pull request and a new state falls into a named answer rather than between four populations.
 *
 * THE ORDER OF THE QUESTIONS IS THE DESIGN:
 *   1. `held-on-purpose`   a `hold:*` label (`armabilityOf`, the predicate arming itself reads) or `awaiting-evidence`:
 *                          somebody said not yet, so nobody is told it is stalled.
 *   2. `red`               blocking checks SETTLED red (not a superseded run: `failingChecksOrder`'s own test). BEFORE
 *                          `conflicted`, because a red pull request already reaches its owner under `pr-checks-failing`
 *                          and `work-gate.test.ts` pins that a conflicted red one is that cause's subject alone (#2209).
 *   3. `conflicted`        BEFORE the green/pending/none question, which is the point: a conflict is code work whether
 *                          or not CI ran, and a conflicted head has stale or absent checks, so requiring green first is
 *                          how #2950 was missed.
 *   4. `hung-check`        a blocking check STARTED more than `CHECK_RUNNING_TOO_LONG_MINUTES` ago and is still running,
 *                          on a pull request that is not a draft (#3120). BEFORE `progressing`, because a running check
 *                          is `progressing` for as long as it runs and a hung one never stops: a11ign/agent-org#83 sat
 *                          4 h in `gate`, held for review that could not start, and nobody was told.
 *   5. `progressing`       no settled-green check yet -- none, or still running -- so the next tick asks again.
 *                          A pull request whose CI never STARTS also reads here: there is no `startedAt` to age, and
 *                          the health signal that wakes `ceo` (#2936's sibling) is the reader of that.
 *   6. `awaiting-author-draft`  green, but still a draft: the author owes "ready", or the rework a verdict named.
 *   7. `awaiting-review`   green, ready, and GitHub's own `reviewDecision` blocks (`reviewStateOf`; an ABSENT field
 *                          is not accused, which is that function's rule).
 *   8. `ejected`           green, ready, review not blocking, and the merge queue REMOVED it for `failed_checks` with its
 *                          head unmoved since (#3019): `pr.ejection` is stamped by the caller from the timeline
 *                          (`queueEjectionOf`). BEFORE `unarmed`, because an ejected PR reads `armed === false` too and
 *                          "arm it by hand" re-enters the queue and fails the same red run again.
 *   9. `unarmed`           green, ready, review not blocking, and `pr.armed === false`. `armed` is stamped by the
 *                          caller from a queue read; ABSENT IS NOT `false`, so an unread arming is never an accusation.
 *
 * A reason is not an order: `STALL_REASONS_WITHOUT_A_CAUSE` says which ones `decide` sends, and why only that one.
 *
 * `nowMs` is an argument so the classifier stays pure under test; the default is the one clock read, the way
 * `awaitingEvidenceStaleOrders` takes its own, so a caller that has no tick time to hand over needs no change.
 *
 * @returns a `STALL_REASON` value
 */
export function stallReasonOf(pr: any, required: string[] | null = null, nowMs: number = Date.now()): string {
  if (!armabilityOf({ labels: labelsOf(pr) }).arm || awaitingEvidence(pr)) return STALL_REASON.HELD_ON_PURPOSE;
  const settled = settledChecksOf(pr, required);
  // a11ign#5528: a red whose every failing check names a review (or a human) as its remedy is a wait on that act, not a failure of the code
  if (settled === false && reviewGateOf(pr, required) !== null) return pr?.isDraft === true ? STALL_REASON.AWAITING_AUTHOR_DRAFT : STALL_REASON.AWAITING_REVIEW;
  if (settled === false) return STALL_REASON.RED;
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return STALL_REASON.CONFLICTED;
  if (settled !== true) return hungCheckOf(pr, required, nowMs) ? STALL_REASON.HUNG_CHECK : STALL_REASON.PROGRESSING;
  return greenStallReason(pr);
}

/**
 * #3120: THE NEWEST RUN OF A BLOCKING CHECK THAT HAS BEEN RUNNING TOO LONG, or `null`. Read from the `statusCheckRollup` the gate
 * already holds -- each check carries `startedAt` -- so it costs no call and no timer.
 *
 * `newestPerName` FIRST, so an older run of the same name still `in_progress` beside a newer settled one does not count. A DRAFT is
 * never asked: a hung check on one is its author's work in progress. A check with NO readable `startedAt` is never accused --
 * absent is not an age, and a run that cannot be aged stays `progressing` as it always did. Of several hung checks the one that
 * started FIRST is named, so the order's key moves only when that check does.
 */
export function hungCheckOf(pr: any, required: string[] | null, nowMs: number): { name: string; startedAt: string; runningMinutes: number; detailsUrl: string | null; } | null {
  if (pr?.isDraft === true) return null;
  const running = blockingChecks(newestPerName(pr?.statusCheckRollup ?? []), required)
    .filter((check) => RUNNING_STATUSES.includes(String(check?.status ?? "").toUpperCase()))
    .map((check) => ({ check, startedMs: Date.parse(check.startedAt ?? "") }))
    .filter(({ startedMs }) => Number.isFinite(startedMs) && nowMs - startedMs > CHECK_RUNNING_TOO_LONG_MINUTES * MS_PER_MINUTE)
    .sort((a, b) => a.startedMs - b.startedMs);
  if (running.length === 0) return null;
  const { check, startedMs } = running[0];
  return { name: String(check.name), startedAt: String(check.startedAt), runningMinutes: Math.floor((nowMs - startedMs) / MS_PER_MINUTE),
    detailsUrl: typeof check.detailsUrl === "string" && check.detailsUrl ? check.detailsUrl : null };
}

/**
 * #3120: THE WORDS OF A `hung-check` ORDER. It names the check, how long it has run and which run it is, so the engineer it wakes can
 * open the run without reading anything else. A run the rollup carried no link for is SAID to be unfound, never guessed.
 */
function hungSentence({ name, startedAt, runningMinutes, detailsUrl }: { name: string; startedAt: string; runningMinutes: number; detailsUrl: string | null; }) {
  const run = detailsUrl ? `the run is ${detailsUrl}` : "the run link was NOT in the check rollup, so find it under the pull request's Checks tab";
  return `its required check \`${name}\` has been running for ${runningMinutes} minutes (started ${startedAt}) and has not finished, `
    + `so the pull request is neither green nor red and nothing will say so; ${run}. Open it, find the step that does not return, and `
    + "CANCEL AND RE-RUN it if it is stuck, or fix what hangs it. A re-run is a new start: if it hangs again you are told again.";
}

/**
 * agent-org#1503 (ADR 0045 cut c, the `guardSweep` family): THE ORG-SIDE VERDICT OF A PULL REQUEST'S TREE-WIDE GUARDS. The same four-part eligibility as the
 * acceptance family (`eligible` is `orgSideAcceptanceEligibility` bound, INJECTED so this file takes only its type), the same merge-ref checkout and the same
 * verdict shape, so `acceptanceGateOf` arms on either with no second path. What it runs is `discover(cwd)`: the checkout's own guards, which declare their
 * membership by the marker (`lib/tree-wide-guard.ts`). THE FLOOR IS ONE: a discovery that finds nothing is `not-run` and says so, because a tree whose
 * marker was renamed would otherwise read `pass` over zero guards, which is the vacuity the sweep's `--min=1` existed to refuse. As in the acceptance
 * family, a checkout that cannot be made or prepared, and a run that timed out, are `not-run`: they say nothing about the pull request.
 *
 * PURE over its seams: an ineligible pull request makes no checkout and runs nothing.
 */
export function treeWideGuardVerdict(pr: any, { eligible, checkout, prepare = () => {}, discover, run, release = () => {} }: {
  eligible: (pr: any) => { eligible: true; } | { eligible: false; reason: string; };
  checkout: (head: string, number: number) => string; prepare?: (cwd: string) => void; discover: (cwd: string) => string[];
  run: (files: string[], cwd: string) => { ok: boolean; lines: string[]; ran: number; timedOut: boolean; }; release?: (cwd: string) => void;
}): OrgSideVerdict {
  const refused = eligible(pr);
  if (!refused.eligible) return { kind: "not-run", head: null, lines: [], why: `tree-wide guards not run on the org side: ${refused.reason}` };
  const head = prHeadOf(pr);
  const number = Number(pr?.number);
  if (head === null || !Number.isInteger(number)) return { kind: "not-run", head, lines: [], why: "tree-wide guards not run: the pull request's head or number was not read" };
  const short = head.slice(0, 8);
  const reason = (error: unknown) => String((error as Error)?.message ?? error).split("\n")[0].slice(0, 160);
  let cwd: string;
  try { cwd = checkout(head, number); } catch (error) {
    return { kind: "not-run", head, lines: [], why: `tree-wide guards not run: no checkout at ${short} (${reason(error)})` };
  }
  try {
    try { prepare(cwd); } catch (error) {
      return { kind: "not-run", head, lines: [], why: `tree-wide guards not run: the checkout at ${short} could not be prepared (${reason(error)})` };
    }
    let files: string[];
    try { files = discover(cwd); } catch (error) {
      return { kind: "not-run", head, lines: [], why: `tree-wide guards not run: the guards could not be listed at ${short} (${reason(error)})` };
    }
    if (files.length < 1) return { kind: "not-run", head, lines: [], why: `tree-wide guards not run: no test file at ${short} declares itself one (the floor is 1), so a pass here would be over nothing` };
    const result = run(files, cwd);
    if (result.timedOut) return { kind: "not-run", head, lines: result.lines, why: `tree-wide guards not run to an end at ${short}: the run timed out` };
    return { kind: result.ok ? "pass" : "fail", head, lines: result.lines,
      why: result.ok ? `${files.length} tree-wide guard file(s) passed at ${short} (${result.ran} tests)` : `tree-wide guards FAILED at ${short} (${files.length} file(s))` };
  } finally {
    release(cwd);
  }
}

/**
 * The pull request's head OID when it reads as a non-empty string, `null` otherwise -- the tree-wide guards need a head to check out.
 * @param pr the pull request whose head OID is read
 */
function prHeadOf(pr: any): string | null {
  return typeof pr?.headRefOid === "string" && pr.headRefOid !== "" ? pr.headRefOid : null;
}

/**
 * agent-org#1503: TWO FAMILIES GATE ONE ARMING, so the verdict `acceptanceGateOf` reads is the first that is not a `pass`, and a `pass` only when every
 * family passed AT THE SAME HEAD. A family that was switched off is simply not in the list; an empty list is no verdict (`null`: the org said nothing).
 */
export function firstRefusalOf(verdicts: OrgSideVerdict[]): OrgSideVerdict | null {
  if (verdicts.length === 0) return null;
  const refusal = verdicts.find((verdict) => verdict.kind !== "pass");
  if (refusal !== undefined) return refusal;
  const heads = new Set(verdicts.map((verdict) => verdict.head));
  if (heads.size !== 1) return { kind: "not-run", head: null, lines: [], why: "the org-side families passed at different heads" };
  return verdicts[0];
}

export type RefusalsShadow = {
  repo: string; number: number; head: string; at: string;
  /** What the home says, and the reason line it would give (`clear` when it passes). */
  home: "pass" | "refuse"; reason: string;
  /** What the project's job said at this head. */
  job: "pass" | "refuse";
  agreement: "agree" | "disagree";
};

/** The `repo#number@head` key one line of the refusals shadow file records. `line` is the JSON line. */
export function seenKeyOf(line: string): string {
  const entry = JSON.parse(line);
  return `${entry.repo}#${entry.number}@${entry.head}`;
}

/**
 * Whether the pull request `pr` is one the outside refusals never ask about: one with no head, one from a fork, or one whose `author` is not an org
 * identity (`ORG_LOGINS`). `head` is its head oid and `author` its author's login.
 */
export function isExternalPull(pr: any, head: string, author: string | undefined): boolean {
  return head === "" || pr?.isCrossRepository !== false || typeof author !== "string" || !ORG_LOGINS.includes(author);
}

/**
 * The home verdict's words for the shadow record: `home` is "pass" when the verdict is clear and "refuse" otherwise, and `reason` the verdict's why,
 * marked "CANNOT ASK" when it could not be asked. `verdict` is what the arming doors said.
 */
export function verdictWords(verdict: DeliberateRefusal): { home: "pass" | "refuse"; reason: string } {
  const home = verdict.kind === "clear" ? "pass" : "refuse";
  const reason = verdict.kind === "clear" ? "clear" : `${verdict.kind === "cannot-ask" ? "CANNOT ASK: " : ""}${verdict.why}`;
  return { home, reason };
}

/**
 * The detail a refusal's log line carries: the reason's first line when `home` is "refuse", and nothing otherwise. `home` is the home verdict and
 * `reason` its why.
 */
export function refusalDetail(home: "pass" | "refuse", reason: string): string {
  return home === "refuse" ? ` -- ${reason.split("\n")[0].slice(0, 200)}` : "";
}

/** The unlabelled set, and every UNRECOGNISED one: ONE order for `product-manager`, exactly as #2084 built it. */
export function reviewBlockedSetOrder(blocked: { number: number; repoKey?: string; code: string; why: string; refusalLifted?: boolean; }[]) {
  if (blocked.length === 0) return [];
  const key = blocked.map((b) => `${subjectRef(b.repoKey, b.number)}:${b.code}`).join(".");
  return [{
    session: "product-manager",
    cause: "pr-review-blocked",
    subject: "pr-review-blocked",
    discriminator: key,
    prompt: `${blocked.length} pull request(s) are green on every required check and NOT held, and `
      + "GitHub's own `reviewDecision` is holding them:\n"
      + blocked.map((b) => `  ${subjectMention(b)}  ${b.code} -- ${b.why}${liftedNote(b)}`).join("\n") + "\n"
      + "NO QUEUE READ IN THIS REPOSITORY TOUCHED THIS FIELD BEFORE #2084 -- only `row-claim`'s own "
      + "claim refusal -- which is why a pull request in this state read as healthy everywhere: #2049 "
      + "was green and armed and unmergeable for over seven hours, and no org read could say why.\n"
      + "REFUSED is a reviewer's `CHANGES_REQUESTED`, and it does NOT clear by being pushed past. Decide "
      + `whether it stands: rework belongs to the session on the PR's \`${SESSION_PREFIX}\` label, and a newer `
      + "review is the only thing that lifts it.\n"
      + "A REFUSAL AT A HEAD THE AUTHOR HAS ALREADY FIXED IS THE #2084 SHAPE -- compare the review's "
      + "commit against `headRefOid` before routing rework nobody owes.\n"
      + "IF A PR HERE SHOULD NOT MERGE, a `hold:` label removes it from this set at once, read by the "
      + "same predicate this order used. One you merely skip stays in the set.",
    causeKey: `product-manager/pr-review-blocked/${key}`,
  }];
}

/**
 * a11ign#3199: THE SENTENCE A LIFTED REFUSAL ADDS TO ITS LINE. Nobody owes rework for it (it was posted for a check that has since cleared at an equal
 * patch, a defect that was in the base), so the set order must not read as one more refusal to chase: its reviewer seat is asked by `draft-awaiting-verdict`.
 */
function liftedNote(refused: { refusalLifted?: boolean; }) {
  return refused.refusalLifted === true
    ? " [LIFTED: posted while a check failed, and none fails at this head with the same patch; no rework is owed -- a fresh review from its reviewer seat is the remedy]"
    : "";
}

/**
 * The two jobs a `hold:` label turns red, and nothing else does: `deliberateRefusals` refuses a held pull
 * request on purpose (`merge-guard.ts --ci-gate`, "IS HELD by ..."), and `gate` is red only because it
 * `needs` it. Named here rather than read off the job so the gate stays a script that runs before any build.
 */
export const HOLD_RED_JOBS = ["deliberateRefusals", "gate"];

export const MS_PER_MINUTE = 60_000;

/**
 * PURE. A RED PULL REQUEST WHOSE ROW WAITS ON AN OPEN NATIVE `blockedBy` EDGE, AT THE HEAD THE WAIT WAS RECORDED AT, IS AN ANSWERED ORDER (#4606).
 * A hold was the only wait the gate read as an answer, so a worker that carried its wait as DATA the way `waiting-conditions.md` prescribes
 * (`--add-blocked-by`) was treated as one that ignored its order: lab#49 at `a5b63eaf` was ordered 6 times against a cap of 3, escalated to
 * `orchestrator`, and `STUCK ... delivered 6 times and the cause is still true` repeated for 63 minutes. Same shape as {@link redOnlyFromAHold},
 * so the same ending: a push (new head) or a closed edge and the order is emitted again, and `endedRuns` writes `RESET` for the key that stopped.
 * NOT "any open edge hides a red": a new head is new work, which is the whole of the guard. `isWaitingRed` is the decider; the stamp is `pr-waits.ts`'s.
 */
export function redWhileWaiting(pr: any) {
  return isWaitingRed(pr);
}

/**
 * agent-org#1185: the machinery flag behind which a re-fail at the same head is its own order. Its switch is `machinery:flag`; `decide` reads it (`sameHeadRefailFlagOn`, in
 * `tick.ts`) and passes the reading in, so this file stays pure of the state directory. OFF is the key every red head has had.
 */
export const SAME_HEAD_REFAIL_FLAG = "checks.sameHeadRefail";

/**
 * The words the FALLBACK is typed instead of the owner's (#3078): `wake.ts` swaps this in for `prompt` only when the order is
 * delivered to {@link DEAD_OWNER_FALLBACK}. The owner's `prompt` reads as though its addressee were alive and says "yours to fix",
 * which would send the fallback to fix code it does not own; so this one says the session is gone and what the receiver does.
 */
export function deadOwnerPrompt({ pr, head8, session, conflicting }: { pr: any; head8: string; session: string; conflicting: boolean; }) {
  return `${subjectMention(pr)} at \`${head8}\` has FAILING checks${conflicting ? " and also CONFLICTS with `main`" : ""}, and the session that owns it, `
    + `\`${session}\`, NO LONGER EXISTS (no workspace carries that label), so nobody is fixing it and this order reached you instead. The fix is NOT yours. `
    + `Read why it is red (\`gh pr checks\` on it) and re-lane it by putting the label of a session that can fix it (\`${SESSION_PREFIX}<name>\`) on the pull request, `
    + "or close it if it is abandoned. A red pull request whose owner is gone keeps other rows out of the pool until someone does.";
}

/**
 * FIRST THING TO DO for a red pull request that also conflicts: a conflicting branch gets no `pull_request` run, so
 * the red on its head is the last run's and nothing will re-test it until the branch is rebased (#3005).
 */
const CONFLICTING_RED_SENTENCE = "IT ALSO CONFLICTS with `main` (GitHub reports it cannot merge), and a branch that conflicts gets no "
  + "`pull_request` run, so the red below is stale and will not clear by itself: FIRST merge or rebase `main` into the branch, "
  + "resolve the conflicts and push, then read what is red on the new run. ";

/**
 * The words of a `pr-checks-failing` order: when the failing run started, whether `main` has moved since,
 * and the question that decides the fix (#2117).
 *
 * TWO REGIMES WITH OPPOSITE REMEDIES, and this prompt names both and picks neither. A run that tested a
 * `main` since fixed (its merge ref computed against the old one) needs a PUSH or `update-branch` --
 * `gh run rerun` reuses the same merge ref and cannot clear it. A run that could not ASK (the rate-limit
 * `arm` regime) needs `gh run rerun`, and there is nothing to push. Same red; what tells them apart is
 * whether the failing assertion names a defect or a refusal. #2087 (2026-09-23) cost two sessions a cycle
 * each, and they reached opposite readings of one PR.
 */
export function failingChecksPrompt({ pr, head8, blocking, baseTip, conflicting, nowMs, refailed = [] }: { pr: any; head8: string; blocking: any[]; baseTip: { sha: string; date: string; } | null; conflicting: boolean; nowMs: number; refailed?: { name: string; earlier: number }[]; }) {
  return `${subjectMention(pr)} at \`${head8}\` has FAILING checks and is blocked. `
    + (refailed.length > 0 ? sameHeadRefailSentence(refailed) : "")
    + (conflicting ? CONFLICTING_RED_SENTENCE : "")
    + `${ownershipSentence(pr, { blocking, nowMs })} `
    + `${baseMovedSentence(failingRunStartedAt(blocking), baseTip)} `
    + "WHICH FIX is decided by what the failing assertion names, and this order does not choose: "
    + "(a) a real defect on your branch -- fix it and push; "
    + "(b) a run that tested a `main` since fixed (a stale merge ref) -- a PUSH or `update-branch`, because "
    + "`gh run rerun` reuses the same merge ref and cannot clear it; "
    + "(c) a check that could not ASK (a rate-limit or other refusal, no defect at all) -- `gh run rerun`, "
    + "there is nothing to push. Read the failing job to see which.";
}

/**
 * agent-org#1185: what a re-fail's order says first. The check FAILED AGAIN at this head, so the rerun the owner (or the tick) made did not clear it and a further rerun is the
 * one thing that cannot: the failing assertion, read from the job's log, is added to the order by the wake tick (`withCiFailureClass`).
 */
const sameHeadRefailSentence = (refailed: { name: string; earlier: number }[]) => `${refailed.map(({ name }) => `\`${name}\``).join(", ")} FAILED AGAIN at this same head: `
  + `${refailed.map(({ name, earlier }) => `${earlier} earlier run${earlier === 1 ? "" : "s"} of \`${name}\``).join(", ")} failed here and a rerun did not clear it, so rerunning it again will not either. `
  + "Read the failing assertion and fix it, or push the change that does. ";

/** The sentence of `failingChecksPrompt` that says whose the fix is, and on whose authority. */
function ownershipSentence(pr: any, { blocking, nowMs }: { blocking: any[]; nowMs: number; }) {
  const { source } = ownerOfPr(pr);
  const branch = `\`${pr.headRefName}\``;
  const sentences = {
    label: "It carries your session label, so it is yours to fix.",
    "closing-row": `It carries no session label, but the row it closes (#${pr?.rowOwner?.row}) is held by you, so it is yours to fix.`,
    "branch-row": `It carries no session label and closes no row you hold, but its branch ${branch} was claimed for row #${pr?.rowOwner?.row}, which is held by you, so it is yours to fix.`,
    "branch-name": `It carries no session label and closes no row you hold, but its branch ${branch} names you, so it is yours to fix.`,
    stamp: `It carries no session label and closes no row you hold, but the worktree its branch ${branch} is checked out in was stamped by you, so it is yours to fix.`,
    "dependency-bot": "A dependency bot opened it and no session works such a pull request, so it is yours to route: re-lane it to a session that should fix it, or close it.",
    "owner-gone": `${capitalised(deadOwnerBasis(pr))}, so it is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR) to a session that can fix it, or close it.`,
    "automation-writer": "The writer app opened it on an `automation/` branch and no session works such a pull request, so it is yours to route: re-lane it (`" + SESSION_PREFIX + "<name>` on the PR) to a session that should fix it, or close it.",
    "chairman-author": "The chairman opened it and no session works it, so it is yours to route: re-lane it (`" + SESSION_PREFIX + "<name>` on the PR) to a session that should fix it, or close it.",
    ceo: unownedSentence(pr, { blocking, nowMs }),
  };
  return sentences[source];
}

/**
 * THE LAST RUNG'S WORDS: the PR number, the red checks and how long they have been red, because nothing else
 * names the PR to a session that was handed it with no history.
 */
function unownedSentence(pr: any, { blocking, nowMs }: { blocking: any[]; nowMs: number; }) {
  const names = blocking.filter((c) => checksSettledGreen([c]) === false).map((c) => String(c?.name ?? c?.context)).join(", ");
  const started = failingRunStartedAt(blocking);
  const age = started === null ? "for an UNKNOWN time (no check carried a start time)"
    : `since ${started} (${Math.max(0, Math.round((nowMs - Date.parse(started)) / MS_PER_MINUTE))} min ago)`;
  const basis = nobodyBasis(pr, `no session label, no live session holding a row it closes or its branch \`${pr.headRefName}\` names, and no live session stamped its worktree`);
  return `NOBODY COULD BE NAMED as its owner: ${basis}. You are the last answer, so it is yours to route. ${subjectMention(pr)} is red on ${names || "an unnamed check"} ${age}. `
    + `Re-lane it to the session that should fix it (\`${SESSION_PREFIX}<name>\` on the PR), or close it if it is abandoned.`;
}

/**
 * When the newest failing blocking check started, or `null`. THE LATEST, not the earliest: "main moved
 * since" is then true of EVERY red check, so the sentence never overstates. `checksSettledGreen([c])`
 * is `false` for exactly the settled-red ones.
 */
export function failingRunStartedAt(blocking: any[]): string | null {
  const started = blocking.filter((c) => checksSettledGreen([c]) === false)
    .map((c) => String(c?.startedAt ?? "")).filter((t) => Number.isFinite(Date.parse(t)));
  return started.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}

/**
 * agent-org#1268: the machinery flag behind which `draft-awaiting-verdict` names the `row-review` skill. Its switch is `machinery:flag`; `decide` reads it (`rowReviewSkillFlagOn`, in
 * `tick.ts`) and passes the reading in, so this file stays pure of the state directory. OFF is today's order with the "leave one comment" contradiction removed.
 */
export const ROW_REVIEW_SKILL_FLAG = "review.rowReviewSkill";

/**
 * agent-org#1325: the machinery flag behind which a pull request the org does not own is ordered for its REVIEW and nothing else. Its switch is
 * `machinery:flag`; `decide` reads it (`prOwnerRoutingFlagOn`, in `tick.ts`) and passes the reading in. OFF is every order as it was.
 */
export const PR_OWNER_ROUTING_FLAG = "prs.ownerRouting";
