/** The four readings the wiring test compares, keyed by the names the row gives them. */
export type Four = Record<"DRAIN_MARKER" | "REVIEWER_STATE_DIR" | "LIVE_STATE_DIR" | "ledgerPathFrom([])", string>;

/** A reading that one start computes lazily and the rest of the run keeps. */
export type LazyFour = { value?: Four };
