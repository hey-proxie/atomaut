// @ts-check
/** The review tree of a pull request: its head fetched, the tree placed at it, and its dependencies given unless the reviewer is outside. */

import { existsSync } from "node:fs";

import { INSIDE, OUTSIDE } from "../../../review/review-trust.ts";
import { reviewTreeLocation } from "../review-checkout.ts";
import type { ReviewRefusal } from "../review-checkout.types.ts";
import { fetchReviewHead } from "../review-head-fetch.ts";
import { REVIEW_CHECKOUT_ROOT, reviewCheckoutPath } from "../reviewer-environment.ts";
import type { CheckoutDependenciesAsync } from "../reviewer-start-async.types.ts";
import { checkoutMismatch,checkoutRefusal, checkoutRefusedBecause, linkedCheckout, OUTSIDE_CHECKOUT_NOTE, REVIEW_GIT } from "../reviewer-start-steps.ts";
import type { CheckoutAnswer } from "../reviewer-start-steps.types.ts";
import type { PlaceCheckoutRequest,PrepareCheckoutRequest, TreeCheckout } from "./checkout.types.ts";
import { defaultGitAsync } from "./real-programs.ts";
import { linkReviewTreeAsync } from "./tree-dependencies.ts";

/**
 * {@link import("../../../reviewer/reviewer-gate-sync.ts").prepareReviewCheckout} over an async `git` and an async dependency step: the same tree, the same calls in the same order, the same answers. Given `expected` (the port's alone, HEY-262), a head
 * whose pull reference cannot be fetched is fetched from its branch ({@link fetchReviewHead}).
 * Worktree add makes the missing parents of the tree, so the first tree needs no directory made for it.
 *
 * @param request the pull request, its session and the checkout's dependencies
 * @param request.pr the pull request's number
 * @param request.session the reviewer's session, which names its checkout
 * @param request.trust whether the reviewer is inside or outside the trust boundary; an outside reviewer's tree is not linked
 * @param request.git runs git and answers its output; the real git by default
 * @param request.exists tells whether a path exists
 * @param request.root the folder the review checkouts are made in
 * @param request.repoRoot the clone the tree is made from, when the caller names one
 * @param request.link links the tree's dependencies; the async step by default
 * @param request.expected the head the port expects the pull request to be at, when given
 */
export async function prepareReviewCheckoutAsync({ pr, session, trust = INSIDE, git = defaultGitAsync, exists = existsSync, root = REVIEW_CHECKOUT_ROOT, repoRoot: given, link, expected }:
  PrepareCheckoutRequest & CheckoutDependenciesAsync): Promise<CheckoutAnswer> {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf } = where;
  return checkoutOrRefusalAsync({ pr, path, repoRoot, ref: refOf(pr), trust, git, exists, link, expected });
}

async function checkoutOrRefusalAsync(request: TreeCheckout): Promise<CheckoutAnswer> {
  try {
    return await checkoutTreeAsync(request);
  } catch (error) {
    return checkoutRefusal(request.pr, request.path, error);
  }
}

async function checkoutTreeAsync({ pr, path, repoRoot, ref, trust, git, exists, link = linkReviewTreeAsync, expected }: TreeCheckout): Promise<CheckoutAnswer> {
  const unfetched = await fetchReviewHead({ run: (arguments_) => git("git", ["-C", repoRoot, ...arguments_]), pr, ref, expected });
  if (unfetched !== null) return checkoutRefusedBecause(pr, path, unfetched);
  const headOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]);
  const head = headOutput.trim();
  const moved = await placeCheckoutAsync({ pr, path, repoRoot, head, git, exists });
  if (moved !== null) return moved;
  if (trust === OUTSIDE) return { path, head, note: OUTSIDE_CHECKOUT_NOTE };
  return linkedCheckout({ pr, path, head }, await link({ path, repoRoot }));
}

async function placeCheckoutAsync({ pr, path, repoRoot, head, git, exists }: PlaceCheckoutRequest): Promise<ReviewRefusal | null> {
  if (exists(path)) await git("git", ["-C", path, ...REVIEW_GIT.detach(head)]);
  else await git("git", ["-C", repoRoot, ...REVIEW_GIT.add(path, head)]);
  const atOutput = await git("git", ["-C", path, ...REVIEW_GIT.at()]);
  const at = atOutput.trim();
  return checkoutMismatch({ pr, path, head, at, present: () => exists(path) });
}
