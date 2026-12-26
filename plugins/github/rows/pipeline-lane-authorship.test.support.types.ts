/** The pull request facts the authorship cases are built from: its author, the files it changes, and its tip commit. */
export type LaneAuthorshipFacts = { author: string; files: readonly string[]; tip: string };
