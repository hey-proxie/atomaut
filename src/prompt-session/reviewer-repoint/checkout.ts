/**
 * A reviewer's tree put at its pull request's current head before an order is typed to it.
 *
 * It is synchronous because the delivery of an order is (`promptOrQueue`), and it runs in the process that types the order (`prompt:session`, the chat listener), never on the board's thread. The board's
 * reviewer port makes its trees with `ticket-mode/reviewer-gate/reviewer-start-async/checkout.ts`; `reviewer-start-async.test.ts` holds the two to the same git calls and answers.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { INSIDE, OUTSIDE } from "../../review/review-trust.ts";
import { reviewTreeLocation } from "../../ticket-mode/reviewer-gate/review-tree/review-checkout.ts";
import type { CheckoutDependencies, ReviewRefusal } from "../../ticket-mode/reviewer-gate/review-tree/review-checkout.types.ts";
import { REVIEW_CHECKOUT_ROOT, reviewCheckoutPath } from "../../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { checkoutMismatch, checkoutRefusal, GIT_TIMEOUT_MS, linkedCheckout, OUTSIDE_CHECKOUT_NOTE, REVIEW_GIT } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { CheckoutAnswer } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.types.ts";
import type { CheckoutFacts, GitRunner, PrepareCheckoutInputs, TreeSource } from "./checkout.types.ts";
import { linkShapedDependencies } from "./tree-dependencies.ts";

/**
 * Puts `session`'s tree at pull request `pr`'s current head and answers where it is, or why it could not: what `prepareReviewCheckoutAsync` does for the board, whose comment says why the reviewer cannot do it itself.
 * A tree that is there is re-pointed, and one that is not is made. A refusal does not stop the order: `repointedForReviewer` puts it in the order's text.
 * @param options the pull request, the reviewer's session, and the dependencies the checkout is made with
 * @param options.pr the pull request whose head the tree is pointed at
 * @param options.session the reviewer's session, whose tree this prepares
 * @param options.trust whether the pull request is inside the org; an outside one gets no dependencies
 * @param options.git runs a git command, and throws when it fails
 * @param options.exists whether a path is there
 * @param options.root the directory the review checkouts are made in
 * @param options.repoRoot the repository root to use, in place of the session's own
 * @param options.link the dependency step to run, in place of the one the tree's shape picks
 */
export function prepareReviewCheckout({ pr, session, trust = INSIDE, git = defaultGit, exists = existsSync, root = REVIEW_CHECKOUT_ROOT,
  repoRoot: given, link }: PrepareCheckoutInputs & CheckoutDependencies): CheckoutAnswer {
  const path = reviewCheckoutPath(session, root);
  const where = reviewTreeSource(session, given, link);
  if ("refusal" in where) return where;
  const { repoRoot, ref: refOf, linkDependencies } = where;
  const ref = refOf(pr);
  return checkoutOrRefuse({ pr, path, repoRoot, ref, trust, git, exists, linkDependencies });
}

function checkoutOrRefuse(facts: CheckoutFacts): CheckoutAnswer {
  try {
    return prepareCheckout(facts);
  } catch (error) {
    return checkoutRefusal(facts.pr, facts.path, error);
  }
}

function prepareCheckout(facts: CheckoutFacts): CheckoutAnswer {
  const head = fetchPullHead(facts);
  placeTreeAt(facts, head);
  const moved = checkoutMismatch({ pr: facts.pr, path: facts.path, head, at: currentHead(facts), present: () => facts.exists(facts.path) });
  if (moved !== null) return moved;
  if (facts.trust === OUTSIDE) return { path: facts.path, head, note: OUTSIDE_CHECKOUT_NOTE };
  return linkedCheckout({ pr: facts.pr, path: facts.path, head }, facts.linkDependencies({ path: facts.path, repoRoot: facts.repoRoot }));
}

function fetchPullHead({ pr, repoRoot, ref, git }: CheckoutFacts): string {
  git("git", ["-C", repoRoot, ...REVIEW_GIT.fetch(pr, ref)]);
  return git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]).trim();
}

function placeTreeAt({ path, repoRoot, exists, git }: CheckoutFacts, head: string): void {
  if (exists(path)) git("git", ["-C", path, ...REVIEW_GIT.detach(head)]);
  else git("git", ["-C", repoRoot, ...REVIEW_GIT.add(path, head)]);
}

function currentHead({ path, git }: CheckoutFacts): string {
  return git("git", ["-C", path, ...REVIEW_GIT.at()]).trim();
}

/**
 * WHERE `session`'s tree comes from and how it is made ready: the repository root (an explicit one wins, as it always did), the private
 * ref a pull request's head is fetched into (keyed for a keyed instance), and the dependency step, which follows the tree's shape and
 * not the key -- or why no tree can be made.
 * @param session the reviewer's session, whose tree is located
 * @param given the repository root to use, when the caller names one
 * @param link the dependency step a caller supplies, in place of the one the tree's shape picks
 */
function reviewTreeSource(session: string, given: string | undefined, link: CheckoutDependencies["link"] = linkShapedDependencies): TreeSource | ReviewRefusal {
  const where = reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  return { repoRoot: where.repoRoot, ref: where.ref, linkDependencies: link };
}

/**
 * The one real `git` of the re-point: it runs with no `GIT_*` variable of this process, and throws when it fails or outlasts its bound.
 * @param command the program to run, `git`
 * @param arguments_ its arguments
 * @param options laid over the run's own options
 */
export const defaultGit: GitRunner = (command, arguments_, options) =>
  execFileSync(command, arguments_, { encoding: "utf8", timeout: GIT_TIMEOUT_MS, ...options, env: sandboxGitEnvironment() });
