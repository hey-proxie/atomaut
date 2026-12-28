import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** Anything that may name its source. */
export type SourceCarrying = { source?: object };

/** Reads one page of a connection from its cursor. */
export type PageReader = (cursor: string | null) => { nodes: any[] | null; pageInfo?: { hasNextPage?: boolean; endCursor: string | null } };

/** The arguments of `takeNodes`. */
export type TakeNodesArguments = { nodes: any[] | null; pageInfo?: { hasNextPage?: boolean; endCursor: string | null } };

/** The page information of a connection, as far as it is read. */
export type PageInfoRead = { hasNextPage?: boolean; endCursor: string | null };

/** The arguments of `graphqlPage`. */
export type GraphqlPageArguments = { run: RowsRun; repo: string; query: string; number: number; cursor: string | null };

/** A repository path, as a read names it. */
export type RepositoryPath = { path: string };
