/** The repository a command line asks about: the `--repo-key=` value, and the `owner/repo` before the `#`, when it names one. */
export type RepositoryAsk = { key: string | undefined; ref: string | null; };

/** A repository the project declares: its key (`""` for the first) and its `owner/repo`. */
export type DeclaredRepository = { key: string; repo: string; };

/** Where a hold is about: the repository's `owner/repo` and key, or the refusal that says why it is not declared. */
export type HoldRepositoryResult = { repo: string; key: string; } | { error: string; };

/** The `--until` condition a command line carries: its value, or the refusal that says why it is not a condition the gate can read. */
export type UntilCondition = { value: string | null; error?: string; };
