import type { ReviewHeads } from "../../../ticket-mode/reviewer-gate/verdict-orders.types.ts";
import type { ReviewTrust } from "../../../review/review-trust.ts";
import type { PrOwner } from "./pr-owner-ladder.types.ts";

/** What the verdict door found on a pull request: the verdict, who gave it, and whether that is the author. */
export type VerdictFound = { verdict: string | null; by: string | null; byIsAuthor: boolean | null; };

/** The inputs of `verdictOrder`: the pull request, what the verdict door found, the review heads, the required checks and the trust. */
export type VerdictOrderInput = { pr: any; found: VerdictFound; heads: ReviewHeads; required?: string[] | null; trust?: ReviewTrust; };

/** The arguments of `settledVerdictOrder`, in order: the pull request, the verdict found, the review heads, the required checks and the trust. */
export type SettledVerdictArguments = [pr: any, found: VerdictFound, heads: ReviewHeads, required?: string[] | null, trust?: ReviewTrust];

/** The inputs of `unreviewedConvincedOrder`: the pull request, what the verdict door found, the review heads and the trust. */
export type UnreviewedInput = { pr: any; found: VerdictFound; heads: ReviewHeads; trust?: ReviewTrust; };

/** Who gave the verdict a pull request has, when that is known. */
export type VerdictBy = { by: string | null; };

/** The inputs of `unverifiedReadyPrompt`: the pull request, who gave the verdict, its short head, and the reasons and ownership sentences. */
export type UnverifiedReadyPromptInput = { pr: any; by: string | null; head8: string; reasons: string; ownership: string; };

/** The inputs of `outsideUnreviewedOrder`: the pull request, the review heads, the session, who authored it and the trust. */
export type OutsideUnreviewedInput = { pr: any; heads: ReviewHeads; session: string; authored: string; trust: ReviewTrust; };

/** The inputs of `insideUnreviewedOrder`: the pull request, what the verdict door found, the review heads, the session, who authored it and the trust. */
export type InsideUnreviewedInput = { pr: any; found: VerdictFound; heads: ReviewHeads; session: string; authored: string; trust: ReviewTrust; };

/** The inputs of `unreviewedInsidePrompt`: the pull request, what the verdict door found and its short head. */
export type UnreviewedInsidePromptInput = { pr: any; found: VerdictFound; head8: string; };

/** The inputs of `notConvincedPrompt`: the pull request, what the verdict door found, its short head and the owner's source. */
export type NotConvincedPromptInput = { pr: any; found: VerdictFound; head8: string; source: PrOwner["source"]; };
