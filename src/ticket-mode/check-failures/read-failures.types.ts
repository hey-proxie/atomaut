
/** A red check and why it failed: the excerpt of its log, or why there is none. */
export type CheckFailure = Readonly<{ name: string; conclusion: string; excerpt: string | null; note?: string }>;

/** What the failures route answers: the failures, when they were asked for. */
export type ReadFailures = { failures?: CheckFailure[] };
