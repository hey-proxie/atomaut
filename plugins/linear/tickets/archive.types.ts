/** A page as Linear answers it. */
export type Page<T> = Readonly<{ nodes: readonly T[]; pageInfo: Readonly<{ hasNextPage: boolean; endCursor: string | null }> }>;

/** An issue at the other end of a relation. */
export type Related = Readonly<{ identifier: string; archivedAt: string | null; state: Readonly<{ type: string }> }>;

/** One direction's page of an issue's relations. */
export type Relations<T> = Readonly<{ nodes: readonly T[]; pageInfo: Readonly<{ hasNextPage: boolean }> }>;

/** A closed issue as the closed list reads it. */
export type ClosedNode = Readonly<{
  identifier: string; completedAt: string | null; canceledAt: string | null; state?: Readonly<{ type: string }>; children: Readonly<{ nodes: readonly unknown[] }>;
  relations: Relations<Readonly<{ relatedIssue: Related }>>; inverseRelations: Relations<Readonly<{ issue: Related }>>;
}>;

/** The nodes of a list read a page at a time, and whether a page was left unread. */
export type PagesRead<T> = Readonly<{ nodes: T[]; more: boolean }>;

/** The `issues` field of a page query's answer. */
export type IssuesPage<T> = { issues: Page<T> };

/** An issue's id and whether it is archived, as a lookup by key reads it. */
export type ArchiveState = { id: string; archivedAt: string | null };

/** The answer of an archive mutation: whether Linear archived the issue. */
export type IssueArchiveAnswer = { issueArchive: { success: boolean } };

/** The completion and cancellation times of a closed test issue, when it has them. */
export type ClosedTimes = Readonly<{ completedAt?: string; canceledAt?: string }>;

/** An issue the upkeep leaves as it is: its archive time, state type and whether it is trashed. */
export type KeptIssue = Readonly<{ archivedAt: string | null; type: string; trashed: boolean }>;
