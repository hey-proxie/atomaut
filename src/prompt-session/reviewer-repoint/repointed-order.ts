/** The text an order to a reviewer is typed as, once the reviewer's tree is at its pull request's current head. */
import { reviewerInstance } from "../../review/review-attribution/reviewer-instance.ts";
import { codeRepositoryOf } from "../../ticket-mode/reviewer-gate/repository-scopes.ts";
import type { CheckoutDependencies } from "../../ticket-mode/reviewer-gate/review-tree/review-checkout.types.ts";
import { prepareReviewCheckout } from "./checkout.ts";
import type { InstanceRef, PromptText, ReviewerDelivery } from "./repointed-order.types.ts";

/**
 * THE TEXT FOR A LIVE REVIEWER, WITH ITS TREE RE-POINTED FIRST (#2771). A tree was re-pointed only for an order
 * whose cause the tick generated, and that cause's key baked in the head it was made at, so it was offered once per pull request:
 * a `reviewer-<n>` already awaiting its verdict was never re-pointed by the second push, and the only path an author is told to
 * use after one (`prompt:session`, a re-prompt or a queued handoff) carried prose alone. Measured on `reviewer-2754`: its tree
 * stayed at the first head while the pull request moved through two more, and its verdict headers named heads its tree was not at.
 *
 * SO EVERY DIRECT PROMPT TO A REVIEWER INSTANCE ASKS FOR IT (`promptOrQueue`), and it is asked when the text is DELIVERED, never when it is
 * written, so a reviewer mid-turn does not have its files switched under a running Acceptance.
 *
 * A REFUSAL DOES NOT SWALLOW THE ORDER: the author's words may exist nowhere else. The text says instead that the tree may be
 * STALE and how to tell, because the verdict header a reviewer writes from the network names the true head and is exactly what
 * makes a stale tree look fine. A session that is no instance of a repository the project DECLARES is returned unchanged: nothing
 * is fetched for it, because no tree of it was ever made (#2991: a KEYED instance of a declared key IS re-pointed, from its clone
 * into its keyed ref, and a declared key whose clone the host does not name gets the refusal text, not silence).
 * @param order the session and the prompt of the delivery
 * @param order.session the session the delivery is for
 * @param order.prompt the text being delivered
 * @param checkout the review checkout's dependencies, each defaulted
 */
export function repointedForReviewer(order: ReviewerDelivery, checkout: CheckoutDependencies = {}): PromptText {
  const instance = reviewerInstance(order.session);
  if (isNotRepointedFor(instance)) return { prompt: order.prompt };
  const pr = instance.number;
  const prepared = prepareReviewCheckout({ pr, session: order.session, ...checkout });
  if ("refusal" in prepared) {
    return { prompt: `${order.prompt}\n\nYOUR CHECKOUT WAS NOT RE-POINTED (${prepared.refusal}). It may be at an OLDER head than `
      + "the pull request: run `git rev-parse HEAD` in it and compare with the head your verdict will name before you trust a run there." };
  }
  return { prompt: `${order.prompt}\n\nYour checkout of #${pr}, \`${prepared.path}\`, has just been re-pointed to the pull request's `
    + `current head \`${prepared.head.slice(0, 8)}\`.` };
}

/**
 * Whether the session names no instance of a repository the project declares, so that no tree is re-pointed for
 * it: no instance at all, or a keyed instance whose clone the host does not name.
 * @param instance the session's reviewer instance, when it names one
 * @returns whether no re-pointing is owed
 */
function isNotRepointedFor(instance: InstanceRef | null): instance is null {
  return instance === null || (instance.key !== "" && codeRepositoryOf(instance.key) === null);
}
