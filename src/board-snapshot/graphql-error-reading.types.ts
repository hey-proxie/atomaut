/** One error from GraphQL's own `errors` array: its type, its message, and the path of the field it names, if any. */
export type GraphqlError = { type: string, message: string, path: string | null };
