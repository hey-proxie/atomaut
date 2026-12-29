/** A run's outcome, as far as a test of the moved addresses reads it: its pull requests and its reason, where its kind has them. */
export type ReadOutcome = Readonly<{ kind: string; prs?: readonly Readonly<{ repo: string; url: string }>[]; reason?: string }>;
