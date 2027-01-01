import type { AsyncGh } from "../index.types.ts";

/** The runners a job line is read through: one for a plain call, and the same with its REST reads conditional on what was read before. */
export type JobLineReaders = Readonly<{ run: AsyncGh; rest: AsyncGh }>;

/** One repository of the organisation, as the GraphQL listing names it. */
export type ListedRepository = Readonly<{ nameWithOwner: string; pullRequests: Readonly<{ totalCount: number; nodes: ReadonlyArray<Readonly<{ url: string }> | null> }> }>;

/** One page of the organisation's repositories. */
export type RepositoryPage = Readonly<{ pageInfo: Readonly<{ hasNextPage: boolean; endCursor: string | null }>; nodes: ReadonlyArray<ListedRepository | null> }>;

/** The checks of one run's check suite: the queued jobs with when each began to wait, and how many run. */
export type SuiteJobs = Readonly<{
  queued: Readonly<{ pageInfo: Readonly<{ hasNextPage: boolean }>; nodes: ReadonlyArray<Readonly<{ startedAt: string | null }> | null> }>;
  running: Readonly<{ totalCount: number }>;
}>;

/** What a GraphQL answer's `data` holds, by which of the two queries was asked. */
export type LineData = Readonly<{ repositoryOwner: Readonly<{ repositories: RepositoryPage }>; nodes: ReadonlyArray<SuiteJobs | null> }>;

/** A run as a REST list names it. */
export type ListedRun = Readonly<{ check_suite_node_id?: unknown }>;

/** One page of a REST list of runs. */
export type RunPage = Readonly<{ total_count?: unknown; workflow_runs?: unknown }>;

/** One GraphQL call: its query and its variables, as `gh` takes them. */
export type Query = Readonly<{ query: string; variables: readonly string[] }>;
