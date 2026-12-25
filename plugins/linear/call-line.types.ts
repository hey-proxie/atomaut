/** A call to Linear: where, with what, the `request` that makes it, and the `log` its line goes to. */
export type LoggedCall = Readonly<{ url: string; init: RequestInit; request: typeof fetch; log: (line: string) => void }>;

/** Ends the line of a call with what came of it. */
export type LineEnder = (came: string) => void;

/** The fields of a failed fetch that name why no answer came: its name and, when there is one, its cause's code and message. */
export type FetchFailure = { name?: string; cause?: { code?: unknown; message?: string } };

/** The body of a GraphQL request, of which only the query text is read. */
export type GraphQLBody = { query?: unknown };
