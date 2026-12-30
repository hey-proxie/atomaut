/** A ticket's claim comments: each comment's body and when it was written. */
export type Claims = { comments: { nodes: { body: string; createdAt: string }[] } };

/** What tells whether a ticket must be taken out of the archive before a comment is posted on it. */
export type Archivable = { id: string; archivedAt: string | null; trashed: boolean | null; state?: { type: string } };

/** A page of a ticket's comments, each with its body, time and whoever wrote it, and where the next page starts. */
export type CommentPage = { nodes: { body: string; createdAt: string; user: { name: string } | null; externalUser: { name: string } | null; botActor: { name: string | null } | null }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

/** A ticket with its id and the first page of its comments. */
export type IssueWithComments = { id: string; comments: CommentPage };

/** The answer of a read of one ticket's comments, which is null when Linear has no such ticket. */
export type IssueCommentsAnswer = { issue: { comments: CommentPage } | null };

/** The ticket and the cursor of the page of its comments to read next. */
export type CommentsCursor = Readonly<{ id: string; identifier: string; after: string | null }>;

/** A ticket named by its key and its id. */
export type TicketRef = Readonly<{ identifier: string; id: string }>;

/** The answer of a comment creation: whether Linear posted it. */
export type CommentCreateAnswer = { commentCreate: { success: boolean } };

/** The answer of a lookup of a comment by its id, which is null when there is none. */
export type CommentLookup = { comment: { id: string } | null };

/** The answer of a ticket unarchive: whether Linear applied it. */
export type IssueUnarchiveAnswer = { issueUnarchive: { success: boolean } };

/** A comment to post on a ticket: its id, the ticket's id and the comment's text. */
export type CommentCreation = Readonly<{ comment: string; issueId: string; body: string }>;

/** A ticket named by its key, with what was read of it before a write. */
export type ReadTicket = Readonly<{ identifier: string; found: Archivable }>;
