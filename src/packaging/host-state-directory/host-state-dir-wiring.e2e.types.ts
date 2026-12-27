/** The three readings the wiring test compares, keyed by the names the row gives them. */
export type Three = Record<"DRAIN_MARKER" | "REVIEWER_STATE_DIR" | "ledgerPathFrom([])", string>;

/** A reading that one start computes lazily and the rest of the run keeps. */
export type LazyThree = { value?: Three };
