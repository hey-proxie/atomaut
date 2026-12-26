/** The reviewer's verdict on a local diff: `convinced`, `not convinced`, or null when it gave none (it could not run, or its reply had no verdict line). */
export type LocalVerdict = "convinced" | "not convinced" | null;

/** One review of one worktree's local diff: the commit and base it was of, the verdict, when it ran, where its text is, and why there is no verdict when there is none. */
export type LocalReviewRecord = Readonly<{ head: string; base: string; verdict: LocalVerdict; at: string; review: string | null; problem?: string }>;

/** The records beside the outcome file, by the worktree's top folder: a run that changes two repositories reviews each. */
export type LocalReviewRecords = Readonly<Record<string, LocalReviewRecord>>;

/** Reads a file's text, given its path. */
export type TextReader = (path: string) => string;

/** What the check says about one create: the refusal that stops it, or the line it prints. */
export type LocalReviewVerdict = Readonly<{ refusal: string | null; note: string | null }>;

/** The create the check is made for: the last review of the tree, its current commit, the base the diff is against, the body, and the ticket's key. */
export type LocalReviewCheck = { record: LocalReviewRecord | null; head: string | null; base: string; body: string; key: string };
