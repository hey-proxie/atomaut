/** A code repository the project declares: its key, and its `owner/name`. */
export type DeclaredRepository = Readonly<{ key: string; repo: string }>;

/** Where a clone was looked up: the answer when one was found, else the keys and names it was tried under. */
export type CloneLookup = { clone: string; } | { tried: string[]; };

/** What {@link repositoryOfClone} reads: the project's declared code repositories, and the reader of a clone's git remote. */
export type CloneRepositoryReads = { code: readonly DeclaredRepository[]; remote: (path: string) => string | undefined };
