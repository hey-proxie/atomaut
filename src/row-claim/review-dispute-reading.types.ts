/**
 * One side of a review at one head: the GitHub review state, and the org session the verdict's own opener line names. `by` is `null` when the opener named nobody, never defaulted to a name.
 */
export type ReviewSide = { state: string, by: string | null };

/** A pull request as a dispute is read from it: its head commit and its reviews. */
export type DisputePullRequest = {
        headRefOid?: string;
        reviews?: {
            state?: string; body?: string; submittedAt?: string;
            commit?: { oid?: string; };
        }[];
    };

/** A pair of contradictory sides: one approval and one refusal of the same head, by different reviewers. */
export type DisputePair = { approved: ReviewSide; refused: ReviewSide; };

/** Anything with a stamp of when it was submitted. */
export type Stamped = { submittedAt?: string };
