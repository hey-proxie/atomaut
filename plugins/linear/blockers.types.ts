/** A ticket's links, as read for the state of its pull requests. Linear's GitHub integration keeps each one's state in its metadata. */
export type Attached = { attachments: { nodes: { url: string; sourceType: string; title?: string | null; metadata: { status?: string } | null }[] } };

/** The relations that block a ticket, as Linear stores them on the blocking ticket: each with that ticket's key, state and links. */
export type BlockerRelations = { inverseRelations: { nodes: { type: string; issue: { identifier: string; branchName: string; state: { type: string; name: string } } & Attached }[] } };

/** A ticket with its id and the relations that block it. */
export type BlockedTicket = { id: string; inverseRelations: { nodes: { type: string; issue: { identifier: string } }[] } };

/** A ticket identified by its id. */
export type TicketId = { id: string };

/** A ticket to look for by its key, with the id it was found under, if it was. */
export type BlockerLookup = Readonly<{ key: string; found: TicketId | undefined }>;

/** The ticket that is blocked, named by its id and its key for the error. */
export type BlockedTarget = Readonly<{ id: string; identifier: string }>;

/** The answer of a blocking relation's creation: whether Linear recorded it. */
export type IssueRelationCreateAnswer = { issueRelationCreate: { success: boolean } };
