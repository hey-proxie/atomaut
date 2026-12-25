/**
 * This file and the gate's entry point, `work-gate.ts`, form an import cycle, so nothing here may read an imported binding at load time: a top-level `const` computed from one would read it before it exists.
 * `AWAITING_EVIDENCE_QUIET_MS` stayed in `work-gate.ts` for that reason, since it multiplies `HOUR_MS`. `work-gate.ts` re-exports every name this file exports, so a caller of the gate is unchanged, and imports stay relative and leaf-shaped.
 */
import { newestPerName } from "../ci/newest-check-run.ts";
import { reviewerSeat, subjectMention, subjectRef } from "../review/review-attribution.ts";
import { armabilityOf } from "../pulls/pr-hold-state.ts";
import { sharedFileOrders } from "./shared-file-orders.ts";
import { toOrchestrator, type OwnerlessAsk } from "./ownerless-asks.ts";
import { equivalentHeads } from "../review/review-verdict.ts";
import { INSIDE, OUTSIDE, declaredIdentities, outsidePrompt, reviewTrustOf, type ReviewTrust } from "../review/review-trust.ts";
import type { DeclaredIdentities } from "../review/review-trust.types.ts";
import { SESSION_PREFIX, BLOCKED_LABEL } from "../project/project-vocabulary.ts";
import { labelsOf, HOUR_MS } from "./vocabulary.ts";
import { conflictStateOf, CONFLICT_STATE, reviewStateOf, REVIEW_STATE } from "./pr-state.ts";
import { reviewableHead, reviewWait, awaitingEvidence, AWAITING_EVIDENCE_LABEL, AWAITING_EVIDENCE_QUIET_HOURS, AWAITING_EVIDENCE_QUIET_MS } from "./causes/pr-reviews.ts";
import { verdictAmong } from "../review/review-verdict.ts";
import { CAUSE_OF_STALL, DEAD_OWNER_FALLBACK, DEPENDENCY_BOT_WORKER_CAUSES, MS_PER_MINUTE, REVIEW_CAUSES, UNOWNED_PR_SESSION, approvedAtHead, failingChecksOrder, isChairmanAuthoredPr, ownerOfPr, ownershipOf, reviewGateOf, settledVerdictOrder } from "./pr-orders/pr-gate-readings.ts";
import { reviewerRoleFile, reviewHeadsOf, awaitingVerdictPrompt } from "../ticket-mode/reviewer-gate/verdict-orders.ts";
import { toDependencyBotWorker } from "./rerouted-orders.ts";
export { reviewerRoleFile, isSettledGreenOf, unrequiredRedOf, reviewHeadsOf } from "../ticket-mode/reviewer-gate/verdict-orders.ts";
export { OUTSIDE_IDLE_MS, OUTSIDE_IDLE_LABEL, fileOutsideIdleTriage, readOutsideIdleBodies, outsideIdleTriage, outsideIdlePrs } from "./outside-idle-triage.ts";
export { OWNERLESS_ASK_FLAG, OWNERLESS_ASK_SESSION, ownerlessRedPrs, ownerlessAskOf, ownerlessAsks, ownerlessUnarmedOrders, type OwnerlessAsk } from "./ownerless-asks.ts";
export { routeDeadOwnerRefusals } from "./rerouted-orders.ts";

/**
 * With the flag on, an OUTSIDE pull request (`reviewTrustOf`) and one the chairman authored keep only the orders that ask a reviewer for a verdict. Its red checks, conflict, not-convinced verdict and changes-requested wake no session: the author of an outside pull request is not ours to wake, and a chairman's pull request is the chairman's to finish. Every pull request order carries the subject `pr-<ref>`, which is what this matches on. PURE.
 *
 * A dependency bot's pull request is OUTSIDE too, and `ownerOfPr` names no session for it, so its red checks, conflict and not-convinced verdict are the one follow-up kept, and they go to `DEPENDENCY_BOT_WORKER_SESSION`, not `ceo`. The reroute happens here, not after the filter, because the filter is what withholds these orders: a reroute after it would never see them.
 * @param orders every order `decide` has made, in the order it made them
 * @param prs the open pull requests, which say who each one's author is
 * @param options the identities the org declares, the ownerless asks and the wakes
 * @param options.declared the identities the org declares, the same reading `perPullRequestOrders` takes
 * @param options.asks the ownerless asks of this tick (`ownerlessAsks`), keyed by subject. An order for an asked pull request is re-addressed to the reader, as
 *   long as it is the cause that ask is for: a red build's `pr-checks-failing`, or an approved pull request's `pr-green-unarmed`
 * @param options.wakes the subjects whose not-convinced verdict still wakes its reader: a same-repository session pull request whose only finding is the missing CI Acceptance run; empty with the flag OFF
 */
export function withholdOutsideFollowUps(orders: any[], prs: any[], { declared, asks = new Map(), wakes = new Set() }: { declared: DeclaredIdentities; asks?: Map<string, OwnerlessAsk>; wakes?: ReadonlySet<string>; }): any[] {
  const withheld = new Set([...reviewOnlyRefs(prs, declared)].map((ref) => `pr-${ref}`));
  const botRefs = new Set(prs.filter((pr) => ownerOfPr(pr).source === "dependency-bot").map((pr) => `pr-${subjectRef(pr.repoKey, pr.number)}`));
  return orders.flatMap((order) => {
    if (botRefs.has(order.subject) && order.session === UNOWNED_PR_SESSION && DEPENDENCY_BOT_WORKER_CAUSES.includes(order.cause)) return [toDependencyBotWorker(order)];
    const ask = asks.get(order.subject);
    if (ask && order.cause === (CAUSE_OF_STALL as Record<string, string>)[ask.reason]) return [toOrchestrator(order, ask)];
    const isOrderable = !withheld.has(order.subject) || REVIEW_CAUSES.includes(order.cause) || (order.cause === "verdict-not-convinced" && wakes.has(order.subject));
    return isOrderable ? [order] : [];
  });
}

/**
 * The pull requests the flag orders for their review only, as `subjectRef`s: an OUTSIDE one (`reviewTrustOf`) and one the chairman
 * authored. `withholdOutsideFollowUps` matches them on an order's subject; `decide` also drops them from `reviewBlocked`'s population BEFORE the
 * `pr-review-blocked` set order is built, because that one order names several pull requests under the subject `pr-review-blocked` and no subject
 * filter can take one pull request out of it. PURE.
 * @param prs the open pull requests
 * @param declared the identities the org declares
 */
export function reviewOnlyRefs(prs: any[], declared: DeclaredIdentities): Set<string> {
  return new Set(prs.filter((pr) => reviewTrustOf(pr, declared) === OUTSIDE || isChairmanAuthoredPr(pr)).map((pr) => subjectRef(pr.repoKey, pr.number)));
}

/**
 * Every order the open pull requests earn: each one's own (`draftOrder`), the checkless ones, the ones GitHub holds for review that
 * no order reached, the later one of each pair that changes one file, then the set-wide one for labelled pull requests nobody has explained.
 * The declared identities are read once per call, and only when a pull request is asked at all.
 * @param prs the open pull requests
 * @param required the required checks, or `null`
 * @param options the base branch's tip, and the clock or the flags' readings
 * @param options.baseTip the base branch's tip (sha and date), when given
 * @param options.now the clock, omitted is `Date.now()`; or `{ nowMs, recheck, rowReviewSkill, sameHeadRefail }`, which is how the flags' readings reach the orders without a 5th
 *   positional parameter (`max-params`). `recheck` omitted is OFF, so a caller that passes a bare clock, as every caller did before, gets the ordering it always got.
 */
export function perPullRequestOrders(prs: any[], required: string[] | null, { baseTip, now = Date.now() }: { baseTip?: any; now?: number | { nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; sameHeadRefail?: boolean; identities?: DeclaredIdentities; }; } = {}) {
  const { nowMs = Date.now(), recheck = false, rowReviewSkill = false, sameHeadRefail = false, identities } = typeof now === "number" ? { nowMs: now } : now;
  let declared = identities;
  const asked = prs.map((pr) => {
    declared ??= declaredIdentities();
    return { pr, order: draftOrder(pr, { required, baseTip, flags: { rowReviewSkill, sameHeadRefail }, trust: reviewTrustOf(pr, declared) }) };
  });
  const unreached = asked.filter(({ pr, order }) => order === null && !isCheckless(pr, nowMs)).map(({ pr }) => pr);
  return [...asked.flatMap(({ order }) => order ?? []), ...checklessPrOrders(prs, nowMs), ...unorderedPrOrders(unreached, required, nowMs),
    ...sharedFileOrders(prs, undefined, { recheck }), ...awaitingEvidenceStaleOrders(prs)];
}

/**
 * The one order this pull request deserves right now, or `null`.
 *
 * This asks what does THIS pull request need, and `decide` asks what does the whole queue need. At most one order, because a pull request in two states at once
 * would be a contradiction rather than two jobs.
 *
 * The review question is asked of every green pull request, draft or not: the draft-only test lives on `draft-convinced-not-ready` in `settledVerdictOrder`.
 * A red pull request is work whether or not it is a draft, and it can never reach the reviewer lane below, which requires green.
 *
 * Keyed on the patch, not the head: `causeKey` moves with the head, and an update-branch, a rebase or an amend is a new head with no new work. The heads are the
 * same work when their patch-equivalent diffs say so (`withPatchIds` reads them, `equivalentHeads` compares them), not when a headline says "Merge branch 'main'",
 * which could not see a conflict resolved by hand.
 *
 * A running head that adds no work stays in the question, because dropping the order for the minutes CI takes would re-arm it after every merge. Only
 * `draft-awaiting-verdict` is emitted from that state: a settled verdict's follow-ups wait for settled checks.
 *
 * A verdict the opener did not attribute counts as settled, by default rather than by reading the comment: waking anyway would re-prompt a reviewer who has
 * already answered, and the cost of being wrong the other way is one author-written verdict going unchallenged, which `ceo`'s spot-check of one verdict in five is the control for.
 *
 * The reviewer seat is `reviewer-<n>`, and its arithmetic lives in `review-attribution.ts`, beside the reader that checks whether a posted review obeyed it: a detector
 * with its own copy would agree with a router that had drifted. The trust is on the order, so the spawn that starts its reviewer reads it from the order and never decides it again.
 * @param pr the pull request
 * @param options the required checks, the base tip, the flags and the trust
 * @param options.required the required checks, or `null`
 * @param options.baseTip the base branch's tip, sha and date, or `null`
 * @param options.flags the flags this tick reads
 * @param options.flags.rowReviewSkill the reading of the row-review skill flag, passed to the verdict prompt
 * @param options.flags.sameHeadRefail the reading of the same-head refail flag, passed to `failingChecksOrder`
 * @param options.trust whether the pull request is inside the org or outside it
 */
function draftOrder(pr: any, options: { required?: string[] | null; baseTip?: { sha: string; date: string; } | null; flags?: { rowReviewSkill?: boolean; sameHeadRefail?: boolean }; trust?: ReviewTrust }) {
  const { required = null, baseTip = null, flags = {}, trust = INSIDE } = options;
  const red = failingChecksOrder(pr, { required, baseTip, sameHeadRefail: flags.sameHeadRefail });
  if (red) return red;
  const waits = waitAndHeadOf(pr, required);
  if (waits === null) return null;
  return reviewRequestOrder(pr, waits, { required, trust, rowReviewSkill: flags.rowReviewSkill });
}

/**
 * The verdict question for a pull request whose review is asked, or `null` when a verdict already answers it or the question is withheld.
 * @param pr the pull request
 * @param waits its review wait state and the head the review is asked of
 * @param waits.wait whether the checks are settled or still running
 * @param waits.head the head the review is asked of
 * @param options the required checks, the trust and the row-review skill flag
 * @param options.required the required checks, or `null`
 * @param options.trust whether the pull request is inside the org or outside it
 * @param options.rowReviewSkill the reading of the row-review skill flag, passed to the verdict prompt
 */
function reviewRequestOrder(pr: any, waits: { wait: "settled" | "running"; head: string; }, options: { required: string[] | null; trust: ReviewTrust; rowReviewSkill?: boolean; }) {
  const { wait, head } = waits;
  const heads = reviewHeadsOf(pr, head, wait);
  const found = verdictAmong(pr, heads.all);
  if (found.verdict !== null) return wait === "settled" ? settledVerdictOrder(pr, found, heads, options.required, options.trust) : null;
  if (evidenceOrConflictWithheld(pr)) return null;
  const approvalOrder = approvalNotCountedOrderWhenHeld(pr, wait, heads);
  if (approvalOrder !== null) return approvalOrder;
  return awaitingVerdictOrder(pr, heads, options);
}

function awaitingVerdictOrder(pr: any, heads: ReturnType<typeof reviewHeadsOf>, options: { trust: ReviewTrust; rowReviewSkill?: boolean; }) {
  const session = reviewerSeat(pr);
  return {
    session,
    cause: "draft-awaiting-verdict",
    subject: `pr-${subjectRef(pr.repoKey, pr.number)}`,
    discriminator: heads.key,
    prompt: options.trust === OUTSIDE ? outsidePrompt(pr, heads.head8, reviewerRoleFile(pr)) : awaitingVerdictPrompt(pr, heads, { rowReviewSkill: options.rowReviewSkill }),
    causeKey: `${session}/draft-awaiting-verdict/pr-${subjectRef(pr.repoKey, pr.number)}/${heads.key}`,
    trust: options.trust,
  };
}

/**
 * The wait state and the head a pull request's review is asked of, or `null` when no review is asked of it: a check that a PERSON clears is the chairman's (a11ign#5528), and a head that is not knowable yet, or a wait that could not be read, asks nothing until the checks settle.
 * @param pr the pull request
 * @param required the required checks, or `null`
 */
function waitAndHeadOf(pr: any, required: string[] | null): { wait: "settled" | "running"; head: string; } | null {
  if (reviewGateOf(pr, required) === "human") return null;
  const wait = reviewWait(pr, required);
  const head = wait === "settled" ? reviewableHead(pr, required) : unchangedRunningHead(pr, wait);
  if (!head || !wait) return null;
  return { wait, head };
}

/**
 * A pull request waiting for an external run is not asked for a verdict, and one that conflicts with its base is not asked for a first look: its next move is the rebase, which `pr-merge-conflict` orders the owner to make and which changes the head, so a verdict now is paid for and then outlived. Both sit AFTER the settled-verdict read on purpose: a verdict already given is still acted on, and only the REQUEST is withheld. `UNREAD` is not `CONFLICTING`: an unknown state is never an accusation.
 * @param pr the pull request
 */
function evidenceOrConflictWithheld(pr: any): boolean {
  return awaitingEvidence(pr) || conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING;
}

/**
 * A green pull request the reviewer already approved at its head, that GitHub still holds for review, is not asked for a verdict again.
 * The reviewer has answered; the question is why the approval does not count, and that belongs to `ceo`, not to a second look.
 * A draft is not ready, so GitHub holding it for review is its normal state: its approval is no question, and it keeps the reviewer's order.
 * @param pr the pull request
 * @param wait its review wait state
 * @param heads its review heads
 */
function approvalNotCountedOrderWhenHeld(pr: any, wait: "settled" | "running", heads: ReturnType<typeof reviewHeadsOf>) {
  if (wait === "settled" && pr.isDraft !== true && approvalNotCountedOf(pr, heads.all)) return approvalNotCountedOrder(pr, heads.key);
  return null;
}

/**
 * The head of a pull request whose checks are running when it adds no work to its predecessor, else `null`. Both patch ids must
 * have been read (`withPatchIds` reads them for a running head only): an unread patch is not an equal one, so a refused read falls back to
 * asking nothing until the checks settle, which is what this gate did before.
 * @param pr the pull request
 * @param wait its review wait state
 */
function unchangedRunningHead(pr: any, wait: "settled" | "running" | null): string | null {
  return wait === "running" && equivalentHeads(pr).length > 1 ? String(pr.headRefOid) : null;
}

/**
 * How long a pull request may sit with no checks at all before its owner is told. A real run appears within a minute of a
 * push, so this is not a race with CI; it is long enough that a quiet PR is a PR no workflow is coming for.
 */
export const CHECKLESS_QUIET_MINUTES = 30;

/**
 * PURE. The pull requests whose rollup is empty, quiet for `CHECKLESS_QUIET_MINUTES`, and not conflicting: the ones no other
 * order can ever reach. `reviewableHead` asks for a settled green head and reads an empty rollup as `null` ("not knowable yet"), so
 * `draftOrder` emitted nothing, `failingChecksOrder` needs red, and `stallReasonOf` files it `progressing`: nobody was ever told.
 *
 * A conflicting pull request is left to `pr-merge-conflict`, whose order says the same thing in better words (a conflicting branch gets no
 * `pull_request` run, so the rebase it asks for is also what starts CI). Absent is not empty: an unread rollup, a missing head or an
 * unparseable `updatedAt` is never an accusation. `updatedAt` is the age, because the list read has no push time and a push, a retarget
 * and a label all move it: the failure it can have is delay (a chatty PR is asked only once it falls quiet), never an order sent to an
 * author whose push CI has not picked up yet.
 *
 * Filed under `pr-checks-failing`, not a new cause, because the audience and the remedy are the same, and a cause is pinned by name in several guards.
 * @param prs the open pull requests
 * @param nowMs the clock, in milliseconds
 */
export function checklessPrOrders(prs: any[], nowMs: number = Date.now()) {
  return (prs ?? [])
    .filter((pr) => pr && Number.isFinite(Number(pr.number)) && isCheckless(pr, nowMs))
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map(checklessOrder);
}

function isCheckless(pr: any, nowMs: number) {
  if (!pr.headRefOid || !Array.isArray(pr.statusCheckRollup) || pr.statusCheckRollup.length > 0) return false;
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return false;
  const quietSince = Date.parse(String(pr.updatedAt ?? ""));
  return !Number.isNaN(quietSince) && nowMs - quietSince >= CHECKLESS_QUIET_MINUTES * MS_PER_MINUTE;
}

function checklessOrder(pr: any) {
  const { session, source, head8, ref, what, remedy } = checklessReading(pr);
  return {
    session,
    ...deadOwnerFallback(session, what, remedy),
    cause: "pr-checks-failing",
    subject: ref,
    discriminator: `checkless-${head8}`,
    prompt: `${what}REMEDY, and it fires CI without a code change: ${remedy}. ${ownershipOf(pr, source, "remedy")}`,
    causeKey: `${session}/pr-checks-failing/${ref}/checkless/${head8}`,
  };
}

function checklessReading(pr: any) {
  const head8 = String(pr.headRefOid).slice(0, 8);
  const { session, source } = ownerOfPr(pr);
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const repoFlag = pr.repo ? ` --repo ${pr.repo}` : "";
  const remedy = `\`gh pr close ${pr.number}${repoFlag} && gh pr reopen ${pr.number}${repoFlag}\` (\`reopened\` is a trigger \`edited\` is not), or push a commit`;
  return { session, source, head8, ref, what: checklessWhat(pr, head8), remedy };
}

function checklessWhat(pr: any, head8: string): string {
  return `${subjectMention(pr)} at \`${head8}\` has NO CHECKS AT ALL, and has had none for ${CHECKLESS_QUIET_MINUTES} minutes of quiet: no workflow ran for this head, `
    + "so it is neither red nor green and the gate will NEVER offer it to a reviewer, which asks only of a settled green head. THE USUAL CAUSE is a RETARGET: "
    + "a workflow filtered to one base gives a pull request opened on another branch no run, and when that branch merges GitHub retargets it, "
    + "an `edited` event that may not start CI. ";
}

/**
 * What an order for a code-free remedy carries beside its owner: where it goes if that session no longer exists, and the words that tell the
 * fallback the remedy is its own to apply. Empty when the owner is the fallback.
 * @param session the owner the order is addressed to
 * @param what the order's account of the problem
 * @param remedy the code-free remedy
 */
function deadOwnerFallback(session: string, what: string, remedy: string) {
  if (session === DEAD_OWNER_FALLBACK) return {};
  return { fallback: DEAD_OWNER_FALLBACK, fallbackOnlyIfAbsent: true,
    fallbackPrompt: `${what}Its owner, \`${session}\`, NO LONGER EXISTS (no workspace carries that label), so this order reached you. The remedy needs no code, so apply it: ${remedy}.` };
}

/**
 * PURE. The pull requests GitHub holds for review that no order reached, quiet for `CHECKLESS_QUIET_MINUTES`. `unreached` is the caller's
 * list of pull requests for which `draftOrder` and `checklessPrOrders` both said nothing: this asks only whether one of them is a pull request
 * that should have been asked, and never repeats a reading those two made.
 *
 * The class is wider than one shape, so the population is defined by what it lacks and not by which check went missing: not a draft, not
 * conflicting (`pr-merge-conflict`'s), not held, not `awaiting-evidence`, GitHub says `REVIEW_REQUIRED`, and no order at all. `REFUSED`
 * is not here (`pr-review-blocked` reports it) and neither is an unreadable decision, which is not a statement about the pull request.
 *
 * Quiet is the later of `updatedAt` and the newest check timestamp, because a re-run started from the Actions page moves no `updatedAt`: a
 * run begun a minute ago on a pull request last touched an hour ago is not a pull request nobody is looking at. Like `isCheckless`, the
 * failure it can have is delay, and an unparseable time is never an accusation.
 *
 * Filed under `pr-checks-failing`, as the checkless one is, keyed `unordered` so it collides with neither that nor a red head's. An approved one is
 * `pr-approval-not-counted` instead: the same reach, a different question, and the approval is not a red build. When `required`
 * was read the order names the required checks absent from the rollup; when it was not, it says so rather than guessing which one went missing.
 * A pull request with no owner goes to `product-manager`, the first reader for the queue, not to the `ceo` rung `ownerOfPr` ends on.
 * @param unreached the pull requests no order reached
 * @param required the required checks, or `null`
 * @param nowMs the clock, in milliseconds
 */
export function unorderedPrOrders(unreached: any[], required: string[] | null, nowMs: number) {
  return (unreached ?? [])
    .filter((pr) => pr && Number.isFinite(Number(pr.number)) && isUnordered(pr, nowMs))
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map((pr) => (approvalNotCountedOf(pr, equivalentHeads(pr)) ? approvalNotCountedOrder(pr, String(pr.headRefOid).slice(0, 8))
      : unorderedOrder(pr, required)));
}

/**
 * PURE. A pull request the reviewer approved at its head, that GitHub still holds as `REVIEW_REQUIRED`. The approval answers the question
 * the review was asked, so the reviewer's order is spent, and no red check is what holds it: a red head never reaches this, its order comes first.
 * `approvedAtHead` is `null` when the reviews were not read, and a null is never an accusation: only a read approval at one of the head's own
 * equivalent heads counts. Review state is read from `reviewDecision`, not from the approval alone, so an approval GitHub already counts is not this.
 * @param pr the pull request
 * @param heads the head's equivalent heads
 */
function approvalNotCountedOf(pr: any, heads: string[]): boolean {
  return reviewStateOf(pr).code === REVIEW_STATE.AWAITING_REVIEW && approvedAtHead(pr, heads) === true;
}

/**
 * The order for `approvalNotCountedOf`: addressed to `ceo`, the one reader no PR's owner holds, because the question is why GitHub does not
 * count an approval that is in hand, and the owner's branch cannot answer it. `ceo` is `UNOWNED_PR_SESSION`, the same session `ownerOfPr` ends
 * on for a PR nobody could name; the brief says this one is not nameless, only misread by the rules. It is filed under its own cause, never
 * `pr-checks-failing`, because nothing on the head is red and the remedy is not a push.
 * @param pr the pull request
 * @param discriminator the head the order is about
 */
function approvalNotCountedOrder(pr: any, discriminator: string) {
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  return {
    session: UNOWNED_PR_SESSION,
    cause: "pr-approval-not-counted",
    subject: ref,
    discriminator,
    prompt: approvalNotCountedPrompt(pr),
    causeKey: `${UNOWNED_PR_SESSION}/pr-approval-not-counted/${ref}/${discriminator}`,
  };
}

function approvalNotCountedPrompt(pr: any): string {
  const head8 = String(pr.headRefOid ?? "").slice(0, 8);
  const what = `${subjectMention(pr)} at \`${head8}\` is APPROVED by a reviewer, and GitHub still holds it for review (\`REVIEW_REQUIRED\`): the approval is not counted. `
    + "Its checks are not red, so no owner's push fixes this, and the reviewer has already answered. ";
  return `${what}WORK OUT WHY: read the branch protection on the base and the review list. The reason is one of: a required review from a code owner or a second reviewer is missing; `
    + "an approval was dismissed or went stale; or the rule asks for a review this approval is not. Then route the PR to whoever can fix it (`" + SESSION_PREFIX + "<name>` on the PR), "
    + "or ask the reviewer for the missing approval. Do not merge it yourself.";
}

function isUnordered(pr: any, nowMs: number) {
  const isUnarmable = !pr.headRefOid || pr.isDraft === true || awaitingEvidence(pr) || !armabilityOf({ labels: labelsOf(pr) }).arm;
  if (isUnarmable) return false;
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return false;
  if (reviewStateOf(pr).code !== REVIEW_STATE.AWAITING_REVIEW) return false;
  const quietSince = lastActivityMs(pr);
  return !Number.isNaN(quietSince) && nowMs - quietSince >= CHECKLESS_QUIET_MINUTES * MS_PER_MINUTE;
}

/**
 * @param pr the pull request
 * @returns the newest of `updatedAt` and every check's start and completion; NaN when `updatedAt` cannot be read
 */
function lastActivityMs(pr: any): number {
  const updated = Date.parse(String(pr.updatedAt ?? ""));
  if (Number.isNaN(updated)) return NaN;
  const stamps = (pr.statusCheckRollup ?? []).flatMap((c: any) => [c?.startedAt, c?.completedAt])
    .map((at: unknown) => Date.parse(String(at ?? ""))).filter((ms: number) => Number.isFinite(ms));
  return Math.max(updated, ...stamps);
}

function unorderedOrder(pr: any, required: string[] | null) {
  const { session, source, head8, ref, what, remedy } = unorderedReading(pr, required);
  return {
    session,
    ...deadOwnerFallback(session, what, remedy),
    cause: "pr-checks-failing",
    subject: ref,
    discriminator: `unordered-${head8}`,
    prompt: `${what}REMEDY: ${remedy}. ${ownershipOf(pr, source, "remedy")}`,
    causeKey: `${session}/pr-checks-failing/${ref}/unordered/${head8}`,
  };
}

function unorderedReading(pr: any, required: string[] | null) {
  const head8 = String(pr.headRefOid).slice(0, 8);
  const owner = ownerOfPr(pr);
  const session = owner.source === "ceo" ? DEAD_OWNER_FALLBACK : owner.session;
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const repoFlag = pr.repo ? ` --repo ${pr.repo}` : "";
  const remedy = `\`gh pr close ${pr.number}${repoFlag} && gh pr reopen ${pr.number}${repoFlag}\` (\`reopened\` starts CI, so the required check is produced), or push a commit`;
  return { session, source: owner.source, head8, ref, what: unorderedWhat(pr, head8, required), remedy };
}

function unorderedWhat(pr: any, head8: string, required: string[] | null): string {
  return `${subjectMention(pr)} at \`${head8}\` is held by GitHub for review (\`REVIEW_REQUIRED\`) and the gate has raised NO order for it for ${CHECKLESS_QUIET_MINUTES} minutes of quiet: `
    + `no reviewer was asked, no failing check was reported, and it is not checkless. ${absentChecksSentence(pr, required)}`
    + "THE CASE THAT FOUND THIS (#3997) was a run that ended without producing `gate`: the one required check never appeared, so the head read as still running for ever. ";
}

/**
 * Which required checks the head does not carry, said only as far as the reading allows: a read list names them, an unread one says so.
 * @param pr the pull request
 * @param required the required checks, or `null`
 */
function absentChecksSentence(pr: any, required: string[] | null) {
  if (required === null) return "The required-check list was NOT read this tick, so which check is absent cannot be said. ";
  const present = newestPerName(pr.statusCheckRollup ?? []).map((c: any) => String(c?.name ?? c?.context));
  const absent = required.filter((name) => !present.includes(name));
  if (absent.length === 0) return "Every required check IS in the rollup, so the cause is not an absent one: read the rollup and the reviewer seat. ";
  return `The required check(s) ${absent.map((name) => `\`${name}\``).join(", ")} are ABSENT from its rollup, which carries ${present.length} other check(s). `;
}

/**
 * One order for the set of labelled pull requests that have said nothing for 48 hours, or none.
 *
 * The label is valid only with a stated evidence source, and the statement is a comment after the label was
 * applied -- so "no comment after it was applied" is the reading of "nobody said what this waits on". A
 * comment anywhere after the application counts, and that is deliberate: this asks whether the wait was
 * explained, and a stale-but-explained wait is `product-manager`'s to audit through the row, not this cause's
 * to re-ask (a judgment cause is keyed on state, so it is not repeated while the set is unchanged).
 *
 * `awaitingSince` unread, `comments` unread, or a comment whose time cannot be parsed is never an order:
 * absence of a reading is not a reading of absence. Keyed on the set of numbers and not on the ages, which
 * move every tick and would re-ask a question whose answer has not changed. Ordered to `product-manager`,
 * whose brief names holds and waits, in `greenUnarmedOrders`' one-order-for-the-set shape.
 * @param prs the open pull requests
 * @param now the clock, in milliseconds
 */
export function awaitingEvidenceStaleOrders(prs: any[], now: number = Date.now()) {
  const stale = staleEvidencePrs(prs, now);
  if (stale.length === 0) return [];
  return [staleEvidenceOrder(stale, now)];
}

function staleEvidencePrs(prs: any[], now: number) {
  return prs.filter((pr) => awaitingEvidence(pr) && evidenceWaitUnexplained(pr, now))
    .sort((a, b) => Number(a.number) - Number(b.number));
}

function staleEvidenceOrder(stale: ReturnType<typeof staleEvidencePrs>, now: number) {
  const key = stale.map((pr) => subjectRef(pr.repoKey, pr.number)).join(".");
  return {
    session: "product-manager",
    cause: "awaiting-evidence-stale",
    subject: "awaiting-evidence-stale",
    discriminator: key,
    prompt: staleEvidencePrompt(stale, now),
    causeKey: `product-manager/awaiting-evidence-stale/${key}`,
  };
}

function staleEvidencePrompt(stale: ReturnType<typeof staleEvidencePrs>, now: number): string {
  const lines = stale.map((pr) => `  ${subjectMention(pr)}  carried \`${AWAITING_EVIDENCE_LABEL}\` for `
    + `${Math.floor((now - Date.parse(pr.awaitingSince)) / HOUR_MS)}h with no comment after it was applied`);
  return `${stale.length} pull request(s) carry \`${AWAITING_EVIDENCE_LABEL}\` and nobody has said what they wait `
    + `on for more than ${AWAITING_EVIDENCE_QUIET_HOURS}h:\n${lines.join("\n")}\n`
    + "The label means the done-when needs an external run whose evidence is not posted yet, and it is valid "
    + "only with that source STATED. WHAT WOULD CLEAR IT: the evidence is posted and the label is removed "
    + "(`gh pr edit <n> --remove-label awaiting-evidence`) -- removing it IS posting the evidence -- or the "
    + "author says on the PR what it waits on and who owns that run. If nobody owns it, the label is hiding a "
    + "stalled PR: route it to the row's owner, or to `orchestrator` when the run is a fleet or lab one. "
    + `It is NOT \`${BLOCKED_LABEL}\`, which has no referent.`;
}

/**
 * Whether a labelled pull request has been quiet since the label went on for longer than the bound.
 * @param pr the labelled pull request
 * @param now the clock, in milliseconds
 */
function evidenceWaitUnexplained(pr: any, now: number) {
  const since = Date.parse(String(pr.awaitingSince ?? ""));
  if (Number.isNaN(since) || !Array.isArray(pr.comments)) return false;
  if (now - since <= AWAITING_EVIDENCE_QUIET_MS) return false;
  return !pr.comments.some((comment: any) => {
    const at = Date.parse(String(comment?.createdAt ?? ""));
    return Number.isNaN(at) || at > since;
  });
}
