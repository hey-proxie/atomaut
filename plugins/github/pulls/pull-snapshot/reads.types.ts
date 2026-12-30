import type { AsyncGh } from "../../index.types.ts";
import type { Clock, PullNode, PullRead, RepositoryFlow, RepositorySnapshot } from "../pull-snapshot.types.ts";

/** What is read of GitHub for the snapshots: a repository's open pull requests, one pull request, and a page of its changed files. */
export type RepositoryReads = Readonly<{ repository(repository: string): Promise<RepositorySnapshot | null>; one(repository: string, number: number): Promise<PullRead | null>; files(repository: string, number: number, cursor: string): Promise<unknown> }>;

/** The options the reads of a repository are made with. */
export type RepositoryReadOptions = { gh: AsyncGh; repository: string; now: Clock };

/** The owner and name of a repository, read from its `owner/name` text. */
export type ParsedRepository = { owner: string; name: string };

/** The options of one read of a pull request by its number. */
export type PullReadOptions = { gh: AsyncGh; repository: string; number: number };

/** The options of one read of a page of changed files. */
export type FilesReadOptions = { gh: AsyncGh; repository: string; number: number; cursor: string };

/** One page of a repository's open list: the flow the repository has, its pull requests, and the cursor of the page after it (null for the last). A page that cannot be read whole is no page: a node dropped or a missing cursor would make the list look complete while pull requests are missing from it. */
export type OpenPage = { flow: RepositoryFlow; nodes: PullNode[]; next: string | null };

/** Reads the page of a repository's open list that follows the cursor given, or the first page for null. */
export type OpenPageReader = (after: string | null) => Promise<OpenPage>;

/** The `pageInfo` of a connection as GitHub answers it, each field unchecked. */
export type PageInfoLike = { hasNextPage?: unknown; endCursor?: unknown };

/** GraphQL's answer to one page of the open list, or to the read of one pull request, before the pull requests are checked. */
export type PullsAnswer = { data?: { repository?: { isPrivate?: unknown; bot?: unknown; pullRequest?: unknown; pullRequests?: { nodes?: unknown[]; pageInfo?: PageInfoLike } } } };

/** GraphQL's answer to one page of a pull request's changed files. */
export type FilesAnswer = { data?: { repository?: { pullRequest?: { files?: unknown } } } };
