import type { linearSource } from "./linear.ts";

/** Builds the source of the tests with the transport given: the source a test asks. */
export type SourceAt = (fetch: typeof globalThis.fetch) => ReturnType<typeof linearSource>;

/** The filter and variables a list of a scope is asked with. */
export type ScopeQuery = { filter: string; variables: Record<string, string> };

/** The body of a request a test sent: its GraphQL text and its variables. */
export type SentQuery = { query: string; variables: unknown };
