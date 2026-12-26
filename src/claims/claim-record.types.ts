/** A row comment as `gh` returns it: its body, when it was written, who wrote it, and its id. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GraphQL gives null for a deleted account, and a code host whose contract has no author for a comment leaves it out
export type RowComment = { body?: string, createdAt?: string, author?: { login?: string } | null, id?: string };
/**
 * A claim record, the newest one on a row. `nothing` is #3407's `Claimed-nothing:` claim: a claim that names no git object on purpose, which is evaluated by the clock and never released.
 */
export type ClaimRecord = { at: number, author: string | null, branch: string | null, worktree: string | null, nothing: boolean };
