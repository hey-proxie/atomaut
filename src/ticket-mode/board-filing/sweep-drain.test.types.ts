/** The options a search of the fake tracker takes: whether it looks at the closed tickets. */
export type SearchOptions = { closed?: boolean };

/** The writer a board's settings name, which a test clears and then restores. */
export type WriterSlot = { writer: unknown };

/** One pass of a board, as a test runs it. */
export type RunPass = () => Promise<void>;
