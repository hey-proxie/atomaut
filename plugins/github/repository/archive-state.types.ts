/** The GraphQL answer of the archive read, with every part it may lack. */
export type ArchiveAnswer = Readonly<{ data?: Readonly<{ repository: ArchiveRepository | null }> }>;

/** The repository of that answer: null for one GitHub does not know. */
type ArchiveRepository = Readonly<{ isArchived?: unknown; pullRequests?: Readonly<{ totalCount?: unknown }> }>;
