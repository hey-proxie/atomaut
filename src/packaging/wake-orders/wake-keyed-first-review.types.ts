import type { ReviewTrust } from "../../review/review-trust.ts";

/** An order that asks a reviewer for a verdict: the seat, why it is sent, the key of that cause, the text and whether the pull request is the org's own. */
export type ReviewerOrder = { session: string, cause: string, causeKey: string, prompt: string, trust: ReviewTrust };
