/** The verdicts a review can carry; `unrecognised` and `none` are not verdicts. */
export type Verdict = "convinced" | "not-convinced" | "needs-decision";

/** The verdict a comment carries, with the head and the author its opener line names. */
export type CommentVerdict = { verdict: Verdict | "unrecognised" | "none"; word: string | null; head: string | null; author: string | null; };

/** The head and the author a verdict's opener line names. */
export type OpenerFields = { head: string | null; author: string | null; };

/** A pull request as the equal-patch reading takes it: its head, and the patch id of each head `withPatchIds` read. */
export type PatchedPull = { headRefOid?: string; patchIds?: Readonly<Record<string, string | null>> };
