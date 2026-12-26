/** A pull request as the review tests build it: its fields by name. */
export type Pr = Record<string, unknown>;
/** The options of a draft: the head its refusal was posted at (or `unrefused` for no refusal), its session label, and fields that replace the defaults. */
export type DraftOptions = { refusedAt?: string; unrefused?: boolean; session?: string; over?: Pr };
