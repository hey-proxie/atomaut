/**
 * Split out of `src/work-gate/pr-orders.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: OWNERLESS_ASK_SOURCES, approvalNotCountedOf, approvalNotCountedOrder, approvalNotCountedOrderWhenHeld, awaitingEvidenceStaleOrders, deadOwnerFallback, evidenceWaitUnexplained, reviewOnlyRefs, routeDeadOwnerRefusals, stalledSinceMs, toDependencyBotWorker, toFreshWorker, unchangedRunningHead. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { newestPerName } from "../newest-check-run.ts";
import { subjectMention, subjectRef } from "../review-attribution.ts";
import { equivalentHeads } from "../review-verdict.ts";
import { OUTSIDE, reviewTrustOf, type DeclaredIdentities } from "../review-trust.ts";
import { SESSION_PREFIX, BLOCKED_LABEL } from "../project-vocabulary.ts";
import { HOUR_MS } from "./vocabulary.ts";
import { reviewStateOf, REVIEW_STATE } from "./pr-state.ts";
import {
  awaitingEvidence, AWAITING_EVIDENCE_LABEL, AWAITING_EVIDENCE_QUIET_HOURS,
  AWAITING_EVIDENCE_QUIET_MS,
} from "./causes/pr-reviews.ts";
import {
  DEAD_OWNER_FALLBACK, DEPENDENCY_BOT_WORKER_SESSION, STALL_REASON, UNOWNED_PR_SESSION,
  approvedAtHead, failingRunStartedAt, hungCheckOf, isChairmanAuthoredPr, ownerOfPr,
} from "./pr-orders/pr-gate-readings.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { blockingChecks, reviewHeadsOf } from "../ticket-mode/reviewer-gate/verdict-orders.ts";

/**
 * agent-org#1671: the owner sources the ask reaches. `ceo` is nobody named and `owner-gone` a dead owner; `chairman-author` is the #1648 case. A dependency
 * bot's pull request keeps its worker (#1368), and an automation writer's keeps its own rung.
 */
export const OWNERLESS_ASK_SOURCES: readonly string[] = Object.freeze(["chairman-author", "ceo", "owner-gone"]);

/** agent-org#1671: the moment a red, ejected or hung pull request's stall began, in ms, or `null` when no time was read. */
export function stalledSinceMs(pr: any, reason: string, required: string[] | null, nowMs: number): number | null {
  const at = reason === STALL_REASON.EJECTED ? pr.ejection?.removedAt
    : reason === STALL_REASON.HUNG_CHECK ? hungCheckOf(pr, required, nowMs)?.startedAt
    : failingRunStartedAt(blockingChecks(newestPerName(pr?.statusCheckRollup ?? []), required));
  const ms = Date.parse(String(at ?? ""));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * agent-org#1368: THE ORDER ADDRESSED TO THE WORKER POOL. Its `causeKey` moves with the session (#2001), since the key is what the wake ledger
 * dedupes on. The `fallback` a `ceo` failing order carries is `product-manager`'s, for a `ceo` that is absent: a worker is not `ceo`, so the
 * fallback is dropped with the rest of the `ceo` addressing.
 */
export function toDependencyBotWorker(order: any) {
  return { ...withoutKeys(order, "fallback", "fallbackOnlyIfAbsent", "fallbackPrompt"), session: DEPENDENCY_BOT_WORKER_SESSION, causeKey: order.causeKey.replace(`${UNOWNED_PR_SESSION}/`, `${DEPENDENCY_BOT_WORKER_SESSION}/`) };
}

/**
 * agent-org#1370: WITH THE FLAG ON, A REFUSAL (`pr-review-blocked`) ON A PULL REQUEST WHOSE OWNER IS GONE (`ownerOfPr` reads `owner-gone`) is ordered to
 * `DEPENDENCY_BOT_WORKER_SESSION` (the engineers pool, the same pool as the dependency bot's, #1368), not to the dead session and not to `product-manager`
 * (`DEAD_OWNER_FALLBACK`), where a fresh worker takes the branch and the row over. The refusal's prompt is kept, with the label's ownership sentence taken out
 * (`toFreshWorker`) and the refusing review's words added: the fresh worker must act on those. The reroute is after `withholdOutsideFollowUps`, which never withholds a worker's pull request.
 * PURE. The flag off, nothing is rerouted and every order stays as it was.
 * @param orders every order `decide` has made, in the order it made them
 * @param prs the open pull requests, which say who owns each one
 */
export function routeDeadOwnerRefusals(orders: any[], prs: any[]): any[] {
  const gone = new Map(prs.filter((pr) => ownerOfPr(pr).source === "owner-gone").map((pr) => [`pr-${subjectRef(pr.repoKey, pr.number)}`, pr]));
  return orders.map((order) => (gone.has(order.subject) && order.cause === "pr-review-blocked" ? toFreshWorker(order, gone.get(order.subject)) : order));
}

/**
 * agent-org#1370: the refusal addressed to a fresh worker. Its `causeKey` moves with the session (#2001). Its prompt says why the worker is new, names the
 * branch it takes up, drops the sentence that says the rework is the LABEL's (the label names the ended session), and carries the refusing review's words.
 */
function toFreshWorker(order: any, pr: any) {
  const { session, causeKey, prompt, ...rest } = order;
  const review = [...(pr.reviews ?? [])].reverse().find((r: any) => r?.state === "CHANGES_REQUESTED");
  const findings = typeof review?.body === "string" && review.body.trim() !== ""
    ? `The refusing review's words:\n${review.body.trim()}`
    : "The refusing review carries no body in this read: read it on the pull request before the rework.";
  return {
    ...rest, session: DEPENDENCY_BOT_WORKER_SESSION, causeKey: causeKey.replace(`${session}/`, `${DEPENDENCY_BOT_WORKER_SESSION}/`),
    prompt: `Its session \`${session}\` has ENDED and nobody holds the row this pull request closes, so this rework is a FRESH worker's: take up `
      + `this pull request's branch \`${pr.headRefName}\` and its row, and act on the refusal below as the reviewer wrote it.\n`
      + `${prompt.replace(/It carries your session label, so [^.]*\.\s*/, "")}\n${findings}`,
  };
}

/**
 * agent-org#1325: the pull requests the flag orders for their review only, as `subjectRef`s: an OUTSIDE one (`reviewTrustOf`) and one the chairman
 * authored. `withholdOutsideFollowUps` matches them on an order's subject; `decide` also drops them from `reviewBlocked`'s population BEFORE the
 * `pr-review-blocked` set order is built, because that one order names several pull requests under the subject `pr-review-blocked` and no subject
 * filter can take one pull request out of it (#1378's first review). PURE.
 */
export function reviewOnlyRefs(prs: any[], declared: DeclaredIdentities): Set<string> {
  return new Set(prs.filter((pr) => reviewTrustOf(pr, declared) === OUTSIDE || isChairmanAuthoredPr(pr)).map((pr) => subjectRef(pr.repoKey, pr.number)));
}

/**
 * #1249: A GREEN PULL REQUEST THE REVIEWER ALREADY APPROVED AT ITS HEAD, THAT GITHUB STILL HOLDS FOR REVIEW, IS NOT ASKED FOR A VERDICT AGAIN.
 * The reviewer has answered; the question is why the approval does not count, and that belongs to `ceo`, not to a second look.
 * A DRAFT IS NOT READY, so GitHub holding it for review is its normal state: its approval is no question, and it keeps the reviewer's order.
 * @param pr the pull request
 * @param wait its review wait state
 * @param heads its review heads
 */
export function approvalNotCountedOrderWhenHeld(pr: any, wait: "settled" | "running", heads: ReturnType<typeof reviewHeadsOf>) {
  if (wait === "settled" && pr.isDraft !== true && approvalNotCountedOf(pr, heads.all)) return approvalNotCountedOrder(pr, heads.key);
  return null;
}

/**
 * The head of a pull request whose checks are RUNNING when it adds no work to its predecessor, else `null` (#3045). Both patch ids must
 * have been read (`withPatchIds` reads them for a running head only): an unread patch is not an equal one, so a refused read falls back to
 * asking nothing until the checks settle, which is what this gate did before.
 */
export function unchangedRunningHead(pr: any, wait: "settled" | "running" | null): string | null {
  return wait === "running" && equivalentHeads(pr).length > 1 ? String(pr.headRefOid) : null;
}

/**
 * What an order for a CODE-FREE remedy carries beside its owner: where it goes if that session no longer exists, and the words that tell the
 * fallback the remedy is its own to apply. Empty when the owner IS the fallback.
 */
export function deadOwnerFallback(session: string, what: string, remedy: string) {
  if (session === DEAD_OWNER_FALLBACK) return {};
  return { fallback: DEAD_OWNER_FALLBACK, fallbackOnlyIfAbsent: true,
    fallbackPrompt: `${what}Its owner, \`${session}\`, NO LONGER EXISTS (no workspace carries that label), so this order reached you. The remedy needs no code, so apply it: ${remedy}.` };
}

/**
 * PURE. #1249: A PULL REQUEST THE REVIEWER APPROVED AT ITS HEAD, THAT GITHUB STILL HOLDS AS `REVIEW_REQUIRED`. The approval answers the question
 * the review was asked, so the reviewer's order is spent, and no red check is what holds it -- a red head never reaches this, its order comes first.
 * `approvedAtHead` is `null` when the reviews were not read, and a null is never an accusation: only a read approval at one of the head's own
 * equivalent heads counts. Review state is read from `reviewDecision`, not from the approval alone, so an approval GitHub already counts is not this.
 */
export function approvalNotCountedOf(pr: any, heads: string[]): boolean {
  return reviewStateOf(pr).code === REVIEW_STATE.AWAITING_REVIEW && approvedAtHead(pr, heads) === true;
}

/**
 * The order for `approvalNotCountedOf` (#1249): ADDRESSED TO `ceo`, the one reader no PR's owner holds, because the question is why GitHub does not
 * count an approval that is in hand, and the owner's branch cannot answer it. `ceo` is `UNOWNED_PR_SESSION`, the same session `ownerOfPr` ends
 * on for a PR nobody could name; the brief says this one is not nameless, only misread by the rules. It is filed under its own cause, never
 * `pr-checks-failing`, because nothing on the head is red and the remedy is not a push.
 */
export function approvalNotCountedOrder(pr: any, discriminator: string) {
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const head8 = String(pr.headRefOid ?? "").slice(0, 8);
  const what = `${subjectMention(pr)} at \`${head8}\` is APPROVED by a reviewer, and GitHub still holds it for review (\`REVIEW_REQUIRED\`): the approval is not counted. `
    + "Its checks are not red, so no owner's push fixes this, and the reviewer has already answered. ";
  return {
    session: UNOWNED_PR_SESSION,
    cause: "pr-approval-not-counted",
    subject: ref,
    discriminator,
    prompt: `${what}WORK OUT WHY: read the branch protection on the base and the review list. The reason is one of: a required review from a code owner or a second reviewer is missing; `
      + "an approval was dismissed or went stale; or the rule asks for a review this approval is not. Then route the PR to whoever can fix it (`" + SESSION_PREFIX + "<name>` on the PR), "
      + "or ask the reviewer for the missing approval. Do not merge it yourself.",
    causeKey: `${UNOWNED_PR_SESSION}/pr-approval-not-counted/${ref}/${discriminator}`,
  };
}

/**
 * #2416: ONE ORDER FOR THE SET OF LABELLED PULL REQUESTS THAT HAVE SAID NOTHING FOR 48 HOURS, or none.
 *
 * THE LABEL IS VALID ONLY WITH A STATED EVIDENCE SOURCE, and the statement is a COMMENT after the label was
 * applied -- so "no comment after it was applied" is the reading of "nobody said what this waits on". A
 * comment ANYWHERE after the application counts, and that is deliberate: this asks whether the wait was
 * EXPLAINED, and a stale-but-explained wait is `product-manager`'s to audit through the row, not this cause's
 * to re-ask (a judgment cause is keyed on state, so it is not repeated while the set is unchanged).
 *
 * `awaitingSince` UNREAD, `comments` UNREAD, or a comment whose time cannot be parsed is NEVER an order:
 * absence of a reading is not a reading of absence. Keyed on the SET of numbers and not on the ages, which
 * move every tick and would re-ask a question whose answer has not changed. Ordered to `product-manager`,
 * whose brief names holds and waits, in `greenUnarmedOrders`' one-order-for-the-set shape.
 */
export function awaitingEvidenceStaleOrders(prs: any[], now: number = Date.now()) {
  const stale = prs.filter((pr) => awaitingEvidence(pr) && evidenceWaitUnexplained(pr, now))
    .sort((a, b) => Number(a.number) - Number(b.number));
  if (stale.length === 0) return [];
  const key = stale.map((pr) => subjectRef(pr.repoKey, pr.number)).join(".");
  const lines = stale.map((pr) => `  ${subjectMention(pr)}  carried \`${AWAITING_EVIDENCE_LABEL}\` for `
    + `${Math.floor((now - Date.parse(pr.awaitingSince)) / HOUR_MS)}h with no comment after it was applied`);
  return [{
    session: "product-manager",
    cause: "awaiting-evidence-stale",
    subject: "awaiting-evidence-stale",
    discriminator: key,
    prompt: `${stale.length} pull request(s) carry \`${AWAITING_EVIDENCE_LABEL}\` and nobody has said what they wait `
      + `on for more than ${AWAITING_EVIDENCE_QUIET_HOURS}h:\n${lines.join("\n")}\n`
      + "The label means the done-when needs an external run whose evidence is not posted yet, and it is valid "
      + "only with that source STATED. WHAT WOULD CLEAR IT: the evidence is posted and the label is removed "
      + "(`gh pr edit <n> --remove-label awaiting-evidence`) -- removing it IS posting the evidence -- or the "
      + "author says on the PR what it waits on and who owns that run. If nobody owns it, the label is hiding a "
      + "stalled PR: route it to the row's owner, or to `orchestrator` when the run is a fleet or lab one. "
      + `It is NOT \`${BLOCKED_LABEL}\`, which has no referent.`,
    causeKey: `product-manager/awaiting-evidence-stale/${key}`,
  }];
}

/** Whether a labelled pull request has been quiet since the label went on for longer than the bound. */
function evidenceWaitUnexplained(pr: any, now: number) {
  const since = Date.parse(String(pr.awaitingSince ?? ""));
  if (Number.isNaN(since) || !Array.isArray(pr.comments)) return false;
  if (now - since <= AWAITING_EVIDENCE_QUIET_MS) return false;
  return !pr.comments.some((comment: any) => {
    const at = Date.parse(String(comment?.createdAt ?? ""));
    return Number.isNaN(at) || at > since;
  });
}
