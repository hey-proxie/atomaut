/**
 * Re-addresses gate orders to the reader that holds the work now: a dependency bot's pull request to the engineers pool, and a refused pull request whose owner is gone to a fresh worker.
 * Each keeps its cause, and its causeKey moves with the session it is addressed to.
 */
import { subjectRef } from "../review/review-attribution.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import { DEPENDENCY_BOT_WORKER_SESSION, UNOWNED_PR_SESSION, ownerOfPr } from "./pr-orders/pr-gate-readings.ts";

/**
 * The order addressed to the worker pool. Its `causeKey` moves with the session, since the key is what the wake ledger
 * dedupes on. The `fallback` a `ceo` failing order carries is `product-manager`'s, for a `ceo` that is absent: a worker is not `ceo`, so the
 * fallback is dropped with the rest of the `ceo` addressing.
 * @param order the order the gate made
 */
export function toDependencyBotWorker(order: any) {
  return { ...withoutKeys(order, "fallback", "fallbackOnlyIfAbsent", "fallbackPrompt"), session: DEPENDENCY_BOT_WORKER_SESSION, causeKey: order.causeKey.replace(`${UNOWNED_PR_SESSION}/`, () => `${DEPENDENCY_BOT_WORKER_SESSION}/`) };
}

/**
 * With the flag on, a refusal (`pr-review-blocked`) on a pull request whose owner is gone (`ownerOfPr` reads `owner-gone`) is ordered to
 * `DEPENDENCY_BOT_WORKER_SESSION` (the engineers pool, the same pool as the dependency bot's), not to the dead session and not to `product-manager`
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
 * The refusal addressed to a fresh worker. Its `causeKey` moves with the session. Its prompt says why the worker is new, names the
 * branch it takes up, drops the sentence that says the rework is the LABEL's (the label names the ended session), and carries the refusing review's words.
 * @param order the refusal order the gate made
 * @param pr the pull request it refuses
 */
function toFreshWorker(order: any, pr: any) {
  const { session, causeKey, prompt, ...rest } = order;
  const findings = refusingReviewWords(pr);
  return {
    ...rest, session: DEPENDENCY_BOT_WORKER_SESSION, causeKey: causeKey.replace(`${session}/`, () => `${DEPENDENCY_BOT_WORKER_SESSION}/`),
    prompt: `Its session \`${session}\` has ENDED and nobody holds the row this pull request closes, so this rework is a FRESH worker's: take up `
      + `this pull request's branch \`${pr.headRefName}\` and its row, and act on the refusal below as the reviewer wrote it.\n`
      + `${prompt.replace(/It carries your session label, so [^.]*\.\s*/, "")}\n${findings}`,
  };
}

function refusingReviewWords(pr: any): string {
  const review = (pr.reviews ?? []).findLast((r: any) => r?.state === "CHANGES_REQUESTED");
  return typeof review?.body === "string" && review.body.trim() !== ""
    ? `The refusing review's words:\n${review.body.trim()}`
    : "The refusing review carries no body in this read: read it on the pull request before the rework.";
}

