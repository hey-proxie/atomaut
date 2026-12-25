// @ts-check
/**
 * A person's start, or restart, of the reviewer for one pull request (HEY-5): a POST with `{ pull, restart?, confirm: true }`, dispatched from `pull-route.ts`.
 *
 * The pool starts it (`pool-review-by-hand.ts`); this route holds the body to what may be asked. A bad body is a 400, a board whose pool reviews nothing a 501, and the pool's refusals keep their status.
 * The path is one of the board's pull request routes, so the ticket hook refuses it to every run (`BOARD_PULL_ROUTE_REFUSAL`).
 */
import { HandReviewRefusal } from "../pool-reviewers/pool-review-by-hand.ts";
import type { HandReview } from "../pool-reviewers/pool-review-by-hand.types.ts";
import { PullRef } from "./pull-route.ts";
import { commonRefusal } from "../board-routes/tracker-write-route.ts";

/** The pool's start, or restart, of a pull request's reviewer. */
export type ReviewByHand = (url: string, how: Readonly<{ restart: boolean }>) => Promise<HandReview>;

type Body = Readonly<Record<string, unknown>>;

/** What the route is given: the pool's review, absent on a board whose pool reviews nothing, and how a pull request reference is read. */
type ReviewDeps = Readonly<{ review?: ReviewByHand; resolve: (ref: unknown) => Promise<Readonly<{ pull: PullRef }> | Readonly<{ error: string }>> }>;

/**
 * The answer to one ask for a review.
 *
 * @param deps the pool's review and the reference reader
 * @param body the request's body
 */
export async function pullReviewRoute(deps: ReviewDeps, body: Body): Promise<[number, unknown]> {
  const { review, resolve } = deps;
  const refusal = commonRefusal(body, "starting a review")
    ?? (body.restart === undefined || typeof body.restart === "boolean" ? null : "restart must be true or false");
  if (refusal !== null) return [400, { error: refusal }];
  if (review === undefined) return [501, { error: "this board's pool starts no review by hand" }];
  const named = await resolve(body.pull);
  if ("error" in named) return [400, { error: named.error }];
  return reviewedBy(review, named.pull.url, { restart: body.restart === true });
}

/**
 * The pool's answer to one ask, its refusals with their status.
 *
 * @param review the pool's review
 * @param url the pull request's address
 * @param how whether its reviewer is retired first
 */
async function reviewedBy(review: ReviewByHand, url: string, how: Readonly<{ restart: boolean }>): Promise<[number, unknown]> {
  try {
    return [200, await review(url, how)];
  } catch (err) {
    if (err instanceof HandReviewRefusal) return [err.status, { error: err.message }];
    throw err;
  }
}
