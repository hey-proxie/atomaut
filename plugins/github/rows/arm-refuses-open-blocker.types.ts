/** `rows` is the edge list per row, or "fail". */
export type Fixture = { rows: Record<number, unknown>; body?: string; existingComment?: string };

/** The body and the existing comment a pull request's cases answer with. */
export type PullCaseFields = { body: string; existingComment: string };
