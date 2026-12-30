import type { ReviewTrust } from "../../review/review-trust.ts";
import type { CheckoutDependencies } from "../../ticket-mode/reviewer-gate/review-tree/review-checkout.types.ts";

/** The git runner, which runs a command and throws when it fails. */
export type GitRunner = (command: string, commandArguments: string[], options?: object) => string;

/** The inputs of preparing a review checkout: the pull request, the reviewer's session, and whether the pull request is inside the org. */
export type PrepareCheckoutInputs = { pr: number; session: string; trust?: ReviewTrust; };

/** What the checkout steps work on: the pull request, its tree, the repository the tree is a worktree of, the ref its head is fetched into, and the seams. */
export type CheckoutFacts = {
  pr: number; path: string; repoRoot: string; ref: string; trust: ReviewTrust;
  git: NonNullable<CheckoutDependencies["git"]>; exists: NonNullable<CheckoutDependencies["exists"]>;
  linkDependencies: NonNullable<CheckoutDependencies["link"]>;
};

/** Where a session's tree comes from: its repository root, the ref a pull request's head is fetched into, and the dependency step. */
export type TreeSource = { repoRoot: string; ref: (pr: number) => string; linkDependencies: NonNullable<CheckoutDependencies["link"]>; };
