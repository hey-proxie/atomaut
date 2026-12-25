/** How many times something has happened so far, as a test reads it. */
export type CallCount = () => number;

/** The `code` an instance answers a pairing request with. */
export type PairCode = Readonly<{ code: string }>;
