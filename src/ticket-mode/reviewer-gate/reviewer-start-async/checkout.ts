// @ts-check
/** The review tree of a pull request: its head fetched, the tree placed at it, and its dependencies given unless the reviewer is outside. */

import { existsSync } from "node:fs";

import { INSIDE, OUTSIDE } from "../../../review/review-trust.ts";
import { log } from "../../pool/journal-entry.ts";
import { reviewTreeLocation } from "../review-tree/review-checkout.ts";
import type { ReviewRefusal } from "../review-tree/review-checkout.types.ts";
import { fetchReviewHead } from "../review-tree/review-head-fetch.ts";
import { REVIEW_CHECKOUT_ROOT, reviewCheckoutPath } from "../reviewer-environment.ts";
import type { CheckoutDependenciesAsync } from "../reviewer-start-async.types.ts";
import { checkoutMismatch,checkoutRefusal, checkoutRefusedBecause, linkedCheckout, OUTSIDE_CHECKOUT_NOTE, REVIEW_GIT } from "../reviewer-start-steps.ts";
import type { CheckoutAnswer } from "../reviewer-start-steps.types.ts";
import type { PlaceCheckoutRequest,PrepareCheckoutRequest, TreeCheckout } from "./checkout.types.ts";
import { discardReviewerChanges, isLinkedWorktree } from "./discard.ts";
import type { DiscardRequest } from "./discard.types.ts";
import { defaultGitAsync } from "./real-programs.ts";
import { linkReviewTreeAsync } from "./tree-dependencies.ts";

/**
 * PREPARE `session`'s tree at pull request `pr`'s CURRENT head, and return where it is -- or say why not.
 * DONE BY THE BOARD, NEVER BY THE REVIEWER: measured 2026-09-24 with `codex sandbox` under the reviewer's own policy
 * (`workspace-write`, `/tmp` writable, network on), `git checkout` and `git fetch` are refused with `Read-only file
 * system` in BOTH a shallow clone and a linked worktree, because codex protects `.git`; reading (`log`, `diff`,
 * `show`, `status`) and writing files in the tree work in both. So the kind was chosen on what else differs: a
 * linked worktree adds no second object store (30 MB against 40 MB) and can be removed in one command.
 *
 * SO A CHECKOUT THAT DOES NOT EXIST IS A REFUSAL, and the order is not sent: an order that names a path the
 * reviewer cannot find is a review of nothing. The same call re-points an existing tree at a new head, which is
 * how the one instance follows every head-changing push.
 *
 * AND A TREE WITH NO DEPENDENCIES IS A REFUSAL TOO (#2498): the last step is {@link linkReviewTreeAsync}, so a tree
 * the order names is one whose Acceptance can run. It stays where it is on a refusal and the next start retries.
 *
 * #2969: FOR A KEYED INSTANCE the repository is its declared CLONE, `reviewCloneOf`'s in `review-checkout.ts`, so `origin` is THAT repository's and the ref
 * is the keyed one `reviewRef` names. A keyed instance with no declared clone is a refusal, never the primary's tree. An explicit
 * `repoRoot` wins, as it always did, so a test names its own.
 * `worktree add` makes the missing parents of `path`, so the first tree needs no directory made for it.
 * #1311: AN OUTSIDE TREE GETS NO DEPENDENCIES. The dependency step puts the host's `node_modules` under the tree, and a stranger's pull request
 * has no business being run against them: the outside reviewer reads the text and runs nothing, so nothing here is linked for it.
 *
 * HEY-706: what the last reviewer left changed in a tree that is there is thrown away first ({@link discardReviewerChanges}); only this start does so, not the re-point of a live reviewer.
 * Given `expected` (HEY-262), a head whose pull reference cannot be fetched is fetched from its branch ({@link fetchReviewHead}).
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
 * @param request.journal writes a line to the board's journal
 * @param request.isLinkedTree tells whether a folder is a linked worktree
 */
export async function prepareReviewCheckoutAsync({ pr, session, trust = INSIDE, git = defaultGitAsync, exists = existsSync, root = REVIEW_CHECKOUT_ROOT, repoRoot: given, link, expected, journal = log, isLinkedTree = isLinkedWorktree }:
  PrepareCheckoutRequest & CheckoutDependenciesAsync): Promise<CheckoutAnswer> {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf } = where;
  return checkoutOrRefusalAsync({ pr, path, repoRoot, ref: refOf(pr), trust, git, exists, link, expected, journal, isLinkedTree });
}

async function checkoutOrRefusalAsync(request: TreeCheckout): Promise<CheckoutAnswer> {
  try {
    return await checkoutTreeAsync(request);
  } catch (error) {
    return checkoutRefusal(request.pr, request.path, error);
  }
}

async function checkoutTreeAsync({ pr, path, repoRoot, ref, trust, git, exists, link = linkReviewTreeAsync, expected, journal, isLinkedTree }: TreeCheckout): Promise<CheckoutAnswer> {
  const unfetched = await fetchReviewHead({ run: (arguments_) => git("git", ["-C", repoRoot, ...arguments_]), pr, ref, expected });
  if (unfetched !== null) return checkoutRefusedBecause(pr, path, unfetched);
  const headOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]);
  const head = headOutput.trim();
  const moved = await placeCheckoutAsync({ pr, path, repoRoot, head, git, exists, journal, isLinkedTree });
  if (moved !== null) return moved;
  if (trust === OUTSIDE) return { path, head, note: OUTSIDE_CHECKOUT_NOTE };
  return linkedCheckout({ pr, path, head }, await link({ path, repoRoot }));
}

async function placeCheckoutAsync({ pr, path, repoRoot, head, git, exists, journal, isLinkedTree }: PlaceCheckoutRequest): Promise<ReviewRefusal | null> {
  await (exists(path) ? moveTreeAsync({ path, head, git, journal, isLinkedTree }) : git("git", ["-C", repoRoot, ...REVIEW_GIT.add(path, head)]));
  const atOutput = await git("git", ["-C", path, ...REVIEW_GIT.at()]);
  const at = atOutput.trim();
  return checkoutMismatch({ pr, path, head, at, present: () => exists(path) });
}

/** Moves the tree that is there to the head `request` names, with what was changed in it thrown away. */
async function moveTreeAsync(request: DiscardRequest): Promise<string> {
  await discardReviewerChanges(request);
  return request.git("git", ["-C", request.path, ...REVIEW_GIT.detach(request.head)]);
}
