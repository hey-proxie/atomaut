import type { ReviewTrust } from "../../../review/review-trust.ts";
import type { ExpectedHead } from "../review-tree/review-head-fetch.types.ts";
import type { CheckoutDependenciesAsync,GitAsync } from "../reviewer-start-async.types.ts";
import type { DiscardRequest } from "./discard.types.ts";

/** The pull request and session a checkout is prepared for, with its trust and the head the port expects. */
export type PrepareCheckoutRequest = { pr: number; session: string; trust?: ReviewTrust; expected?: ExpectedHead; } & Partial<Pick<DiscardRequest, "journal" | "isLinkedTree">>;

/** What the steps of a review tree's checkout work on: the pull request, its tree and clone, and how git and the filesystem are asked. */
export type TreeCheckout = { pr: number; path: string; repoRoot: string; ref: string; trust: ReviewTrust; git: GitAsync; exists: (path: string) => boolean; link: CheckoutDependenciesAsync["link"]; expected: ExpectedHead | undefined; } & Pick<DiscardRequest, "journal" | "isLinkedTree">;

/** What placing a checkout at its head needs: the pull request, its tree and clone, the head, and how git and the filesystem are asked. */
export type PlaceCheckoutRequest = Pick<TreeCheckout, "pr" | "path" | "repoRoot" | "git" | "exists" | "journal" | "isLinkedTree"> & { head: string; };
