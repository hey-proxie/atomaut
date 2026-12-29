import type { ReviewTrust } from "../../review/review-trust.ts";
import type { CheckoutDependencies } from "../../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { GitCommand } from "./removal-steps.types.ts";

/** A review checkout that is ready: its path, the head it is at, and a note when there is one. */
export type PreparedCheckout = { path: string; head: string; note?: string; };

/** Why a review checkout could not be made ready. */
export type RefusalOutcome = { refusal: string; };

/** The outcome of preparing a review checkout: ready, or refused with the reason. */
export type CheckoutOutcome = PreparedCheckout | RefusalOutcome;

/** What the checkout steps work on: the pull request, its tree, the repository the tree is a worktree of, the ref its head is fetched into, and the seams. */
export type CheckoutFacts = {
  pr: number; path: string; repoRoot: string; ref: string; trust: ReviewTrust;
  git: GitCommand; exists: NonNullable<CheckoutDependencies["exists"]>;
  linkDependencies: NonNullable<CheckoutDependencies["link"]>;
};
