/** What a fresh read of a row says: its labels, and its Status on the board (`null` when it is not on the board). */
export type PromotedRowFacts = { labels: string[]; boardStatus: string | null; };
