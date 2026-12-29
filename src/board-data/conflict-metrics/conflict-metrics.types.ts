/** The times of a pull request that its lifetime is measured between. */
export type DatedPull = { createdAt?: string; mergedAt?: string };

/** A pull request with the files it changed. */
export type TouchingPull = { number: number; files?: { path: string }[] };
