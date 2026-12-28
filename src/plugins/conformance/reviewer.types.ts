import type { Reviewer, ReviewerRef } from "../contracts/reviewer.types.ts";
/** The pull request, at its head, that the suite starts a reviewer for. */
export type ReviewerProbe = Readonly<{ ref: ReviewerRef }>;

export type Subject = Readonly<{ reviewer: Reviewer; probe: ReviewerProbe }>;
