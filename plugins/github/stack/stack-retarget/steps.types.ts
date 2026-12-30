/** A generator step of the sweep: it asks `gh` for a line of arguments and is answered with its printed text. */
export type Step<T> = Generator<string[], T, string>;

/** What one `gh` call answered: its printed text, or the failure it threw. */
export type GhAnswer = { printed: string } | { failure: unknown };
