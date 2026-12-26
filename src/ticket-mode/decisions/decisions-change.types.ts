/** The lines of a ticket's Decisions that changed: the new ones (`added`, which the pull requests must meet), the old ones that are gone, and the change as a `diff` block with the lines around it. The Decisions are the sections headed Decisions or Behaviour, and the lines that mark themselves as the chairman's. */
export type DecisionsChange = Readonly<{ added: readonly string[]; removed: readonly string[]; diff: string }>;

/** The new and the gone lines of a change, which is all that says what kind of entries it adds. */
export type ChangedLines = Pick<DecisionsChange, "added" | "removed">;

/** What a test round holds: its record's outcome, and the head each pull request had at the round, by URL. */
export type DecisionsRound = Readonly<{ outcome?: object; heads?: Record<string, string | null> }>;
