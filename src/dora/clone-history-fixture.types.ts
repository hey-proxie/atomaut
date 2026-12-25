/** A commit on `refs/heads/main`: its parents are the marks (1-based positions in the list) of earlier commits, the one before it when not named. */
export type FixtureCommit = { parents?: number[]; tag?: "lightweight" | "annotated" };
