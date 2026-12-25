/** The verdicts a review can carry; `unrecognised` and `none` are not verdicts. */
export type Verdict = "convinced" | "not-convinced" | "needs-decision";

/** A comment as the verdict reader takes it: its text, its id, its author's login, and whether it is a review body. */
export type VerdictComment = { body: string; id?: number | string; author?: string | null; review?: boolean; };

/** A verdict as it is found at one head: who wrote it, whether that is the pull request's author, and how many comments were read. */
export type HeadVerdict = { verdict: Verdict | null; by: string | null; byIsAuthor: boolean | null; id: number | string | null; examined: number; };

/** The verdict a comment carries, with the head and the author its opener line names. */
export type CommentVerdict = { verdict: Verdict | "unrecognised" | "none"; word: string | null; head: string | null; author: string | null; };

/** The head and the author a verdict's opener line names. */
export type OpenerFields = { head: string | null; author: string | null; };

/** The newest verdict at a head: the comment that carries it, and what the reader made of it. */
export type NewestVerdict = { comment: { id?: number | string; }; parsed: CommentVerdict; };

/** The inputs of reading the verdict at one head. */
export type VerdictAtHeadInputs = { comments: VerdictComment[]; head: string; prAuthor?: string | null; };

/** The inputs of finding the newest verdict at one head. */
export type NewestVerdictInputs = { comments: VerdictComment[]; head: string; prAuthor: string | null; };

/** The inputs of turning a found verdict into the head's verdict. */
export type VerdictFromInputs = { comment: { id?: number | string; }; parsed: CommentVerdict; prAuthor: string | null; examined: number; };

/** A refusal and the check runs that failed at its commit and at the head, where an unread list is `null` or `undefined`. */
export type RefusalReading = { refused: boolean; failingThen: readonly string[] | null | undefined; failingNow: readonly string[] | null | undefined; };

/** A comment or review body as `verdictBearers` lists it: its text, its id, its author's login, and whether it is a review. */
export type VerdictBearer = { body: string; id?: number | string; author: string | null; review: boolean; };

/** The places a verdict is read from: a pull request's comments and reviews, as `gh` returns them. */
export type VerdictSources = { comments?: any[] | null; reviews?: any[] | null; };

/** The mark that says a comment is a review body. */
export type ReviewMark = { review: boolean; };

/** An item with the time it was written, in milliseconds. */
export type TimedItem = { at: number; };
