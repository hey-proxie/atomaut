/** The rounds the board has started on each finding of a run, by the finding's key. */
export type FindingRounds = Readonly<Record<string, number>>;

/** A reviewer's block a round answers: the pull request it stands on, and the review's text. */
export type Finding = Readonly<{ url: string; body: string }>;

/** One finding of a review: the key it is matched by across rounds, and the lines that state it. */
export type Stated = Readonly<{ key: string; lines: readonly string[] }>;
