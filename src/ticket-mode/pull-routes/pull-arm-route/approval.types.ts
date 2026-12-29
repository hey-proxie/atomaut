/** Why a condition is not met. */
export type Unmet = Readonly<{ reason: string }>;

/** The newest review of an author that is not a comment: its state, and the commit it is at. */
export type ReviewVerdict = Readonly<{ state: string; commit: string | null }>;
