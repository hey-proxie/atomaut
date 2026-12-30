/** A GraphQL answer: its data, or the errors Linear gave instead. */
export type GraphQLAnswer<T> = { data?: T; errors?: { message: string }[] };

/** A list of nodes, as Linear answers a connection. */
export type Nodes<T> = { nodes: T[] };

/** The `issues` field of an answer, holding a list of nodes. */
export type IssuesNodes<T> = { issues: Nodes<T> };

/** The answer of a ticket update: whether Linear applied it. */
export type IssueUpdateAnswer = { issueUpdate: { success: boolean } };

/** A ticket to move to a state: its key, its id, the state's id, and the state's name for the error. */
export type IssueMove = Readonly<{ identifier: string; id: string; stateId: string; state: string }>;

/** One batch of keys to read, each with its parsed team and number, and the fields read of each ticket. */
export type BatchRead = Readonly<{ batch: readonly (readonly [string, RegExpExecArray])[]; fields: string }>;

/** One attempt at a create: whether Linear did not answer it, and what it made, or the error it threw. */
export type CreateAttempt<T> = { isLost: boolean; made: T | null } | { isLost: boolean; error: unknown };

/** The state a ticket is moved to, by the ticket's id and the state's id. */
export type IssueStateChange = { id: string; stateId: string };
