/** The `git` steps that put a review tree at a pull request's head, over the `git` it is handed. */
import { OUTSIDE } from "../../review/review-trust.ts";
import { checkoutMismatch, linkedCheckout, OUTSIDE_CHECKOUT_NOTE, REVIEW_GIT } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { CheckoutFacts, CheckoutOutcome } from "./checkout-steps.types.ts";

export function prepareCheckout(facts: CheckoutFacts): CheckoutOutcome {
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
