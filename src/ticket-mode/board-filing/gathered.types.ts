/** What a rule is matched against: a finding's words, and the repositories it is about. */
export type Gatherable = Readonly<{ title: string; description: string; repositories: readonly string[] }>;

/** The current `owner/name` of a repository or a clone key, lower-cased, or undefined for one that names none. */
export type RepositoryName = (repository: string) => string | undefined;
