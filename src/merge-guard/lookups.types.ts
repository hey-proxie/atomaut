/** One attempt at a read the lookups make: the lookup turns its failure into null. */
export type LookupRead<T> = () => T;

/** A closing issue of a pull request: its number, repository, title and labels. */
export type ClosingIssue = { number: number; repo?: string; title?: string; labels: string[]; };

/** A recently merged pull request that closes rows: its number, body and the row numbers it resolves. */
export type RecentClosesPr = { number: number; body: string; resolved: number[]; };
