/** The arguments of an `edit` with its repository settled, or the refusal of one whose repository cannot be said. */
export type EditRepository = { rest: string[] } | { refusal: string; };

/** The arguments of an `edit`, split: the values `--repo` and `-R` gave, and every other argument. */
export type NamedRepositories = { others: string[]; long: string[]; short: string[]; };

/** A repository flag: the list its value joins, and the value written in the argument itself. Both are absent for any other argument. */
export type RepositoryFlag = { list?: "long" | "short"; value?: string; };
