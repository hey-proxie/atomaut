/** The answer of one question asked of git: what it printed, or that it refused. */
export type Answer = { out: string } | { refused: true };
