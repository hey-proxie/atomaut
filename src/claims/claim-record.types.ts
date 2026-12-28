/** A row comment as `gh` returns it: its body, when it was written, who wrote it (left out when the account was deleted, or the code host names none), and its id. */
export type RowComment = { body?: string, createdAt?: string, author?: { login?: string }, id?: string };
/**
 * A claim record, the newest one on a row. `nothing` is #3407's `Claimed-nothing:` claim: a claim that names no git object on purpose, which is evaluated by the clock and never released.
 */
export type ClaimRecord = { at: number, author: string | null, branch: string | null, worktree: string | null, nothing: boolean };
