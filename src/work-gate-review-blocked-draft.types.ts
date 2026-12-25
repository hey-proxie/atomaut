/** A pull request as the review tests build it: its fields by name. */
export type Pr = Record<string, unknown>;
/** The options of a draft: the head its refusal was posted at, its session label, and fields that replace the defaults. */
export type DraftOptions = { refusedAt?: string | null; session?: string | null; over?: Pr };
