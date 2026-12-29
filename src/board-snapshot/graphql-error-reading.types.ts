/** One error from GraphQL's own `errors` array: its type, its message, and the path of the field it names, if any. */
export type GraphqlError = { type: string, message: string, path: string | null };

/** What a failed run throws, as far as the answer it carried is read. */
export type FailedRun = { stdout?: unknown };

/** An answer of GraphQL, as far as its errors are read. */
export type ErrorAnswer = { errors?: unknown };

/** One entry of GraphQL's `errors` as it arrived, each field still to be checked. */
export type RawGraphqlError = { type?: unknown; message?: unknown; path?: unknown };
