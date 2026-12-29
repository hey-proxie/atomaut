import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { CrossReferencingPull } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/** Anything that may name its source. */
export type SourceCarrying = { source?: CrossReferencingPull };

/** Reads one page of a connection from its cursor. */
export type PageReader<Node> = (cursor: string | null) => ConnectionPage<Node>;

/** One page of a connection: its nodes and whether another follows. */
export type ConnectionPage<Node> = { nodes: Node[] | null; pageInfo?: PageInfoRead };

/** The page information of a connection, as far as it is read. */
export type PageInfoRead = { hasNextPage?: boolean; endCursor: string | null };

/** The arguments of `graphqlPage`. */
export type GraphqlPageArguments = { run: RowsRun; repo: string; query: string; number: number; cursor: string | null };

/** A repository path, as a read names it. */
export type RepositoryPath = { path: string };

/** GraphQL's answer to the read of a row's cross-reference timeline. */
export type CrossReferenceAnswer = { data: { repository: { issue: { timelineItems: ConnectionPage<SourceCarrying> } } } };

/** GraphQL's answer to the read of a pull request's changed files. */
export type ChangedFilesAnswer = { data: { repository: { pullRequest: { files: ConnectionPage<RepositoryPath> } } } };
