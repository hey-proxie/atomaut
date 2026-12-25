/** The overrides a fact-reading test gives the claim's open and merged pull requests. */
export type FactsOverride = { openPrs?: object[]; mergedPrs?: object[] };
/** A reading's `why`, read off a reading that is held. */
export type WhyOf = { why: string };
/** One tick's moves and skips, by row: the move each row has, and the reason each skipped row was left out. */
export type MovesSeen = { moves: Map<number, unknown>; skipped: Map<number, string> };
