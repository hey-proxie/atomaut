import type { PrCommit } from "../index.types.ts";

/** A pull request as an unanswered refusal is counted from it: its author, its reviews and its commits. */
export type RefusalPullRequest = {
        author?: { login?: string; };
        reviews?: { state?: string; submittedAt?: string; }[];
        commits?: PrCommit[];
    };
