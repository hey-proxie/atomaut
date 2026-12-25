/** A blocker row as the tracker reads it: its state and its body. */
export type BlockerRow = { state: string; body: string; };

/** The read of a blocker by its row number, or `null` when it cannot be read. */
export type BlockerRead = { read: (number: number) => BlockerRow | null; };

/** An edge from a filing onto one of its blockers: the blocker's row number, and what the tracker reads of it. */
export type BlockerEdge = { number: number; blocker: BlockerRow | null };
