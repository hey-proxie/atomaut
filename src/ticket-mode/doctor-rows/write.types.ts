/** What the board keeps of its doctor rows: the UTC day it last wrote them, and when a doctor last gave none since. */
export type KeptRows = Readonly<{ written?: string; failedAt?: number }>;

/** A board's rows as it holds them: what is kept, and the write under way, or null. */
export type RowsState = { kept: KeptRows; pending: Promise<void> | null };

/** Work a test runs while it reads what the board logs. */
export type Work = () => Promise<void>;
