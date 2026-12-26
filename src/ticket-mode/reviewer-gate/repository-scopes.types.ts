export type ScopeRepository = { repo: string };

export type Scope = { key: string, code: ScopeRepository | null, tracker: ScopeRepository | null };

/** One scope the project declares: its key and the repository it is in. */
export type ScopeDeclaration = { key: string; repo: string };

/** What the project declares for one scope: its tracker and its code, each a list of scope declarations. */
export type ProjectDeclaration = { tracker: readonly ScopeDeclaration[]; code: readonly ScopeDeclaration[] };
