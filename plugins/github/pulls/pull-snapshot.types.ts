import type { AsyncGh } from "../index.types.ts";
import type { AuthoredNode, BaseRefNode, CheckContextNode, CommentEntryNode, CommitNode, LabelNode, NodeConnection, ReviewEntryNode, ThreadNode, TimelineNode } from "./pull-node.types.ts";

/** One pull request as GitHub's query answers it (`PULL_SELECTION`), with every page of its check list in its rollup, `isRequired` set on each check from the names its base requires, and `rollupCut` saying why when the list could not be read whole. */
export type PullNode = AuthoredNode & {
  number: number;
  url?: string;
  state?: string;
  title?: string;
  body?: string;
  isDraft?: boolean;
  isCrossRepository?: boolean;
  headRefName?: string;
  headRefOid?: string;
  baseRefName?: string;
  updatedAt?: string;
  mergeable?: string;
  mergeStateStatus?: string;
  labels?: NodeConnection<LabelNode>;
  timelineItems?: NodeConnection<TimelineNode>;
  holdEvents?: NodeConnection<TimelineNode>;
  files?: NodeConnection<{ path?: string }>;
  reviews?: NodeConnection<ReviewEntryNode>;
  comments?: NodeConnection<CommentEntryNode>;
  reviewThreads?: NodeConnection<ThreadNode>;
  commits?: NodeConnection<{ commit?: CommitNode }>;
} & Partial<{
  reviewDecision: string | null;
  lastEditedAt: string | null;
  mergeQueueEntry: { state?: string; position?: number } | null;
  autoMergeRequest: { enabledAt?: string } | null;
  baseRef: BaseRefNode | null;
  rollupCut: string | null;
}>;

/** Whether a repository is private and holds the merge bot on its default branch: what decides if its flow is the merge bot (`isMergeBotFlow`). */
export type RepositoryFlow = Readonly<{ private: boolean; mergeBot: boolean }>;

/** A pull request and the flow of its repository. */
export type PullRead = Readonly<{ node: PullNode; flow: RepositoryFlow }>;

/** A repository's open pull requests as they were read at `at` (ms). `complete` is false when more were open than the pages read held: the list is then no list of them all. */
export type RepositorySnapshot = Readonly<{ repository: string; at: number; complete: boolean; flow: RepositoryFlow; pulls: ReadonlyMap<number, PullNode> }>;

/** The readers of the plugin's pull requests and repositories, each answering null for "could not ask". */
export type PullSnapshots = Readonly<{
  /** The open pull requests of `repository` (`owner/name`), or null for "could not ask". */
  snapshot(repository: string): Promise<RepositorySnapshot | null>;
  /**
   * Pull request `number` of `repository` from the snapshot, else read by number once; null for "could not ask" and for a pull request that is none. A pull request not in the snapshot is read by number, once. The plugin reads a pull request by number only here, apart from the modules `no-per-pull-reads.test.ts` names with their reasons.
   */
  pull(repository: string, number: number): Promise<PullRead | null>;
  /** Drops the snapshot of `repository`: the next read of it is a fresh one. Call it after a write to the repository. */
  invalidate(repository: string): void;
  /** Forgets the remembered read of pull request `number` of `repository` once it is no longer open, and keeps a read of it in flight from being kept: the next read of it is a fresh one. */
  forget(repository: string, number: number): void;
  /**
   * Whether the head `head` of pull request `number` holds the merge bot (`merge-flow/merge-flow.ts`): read once per head.
   * @param repository the repository, as `owner/name`
   * @param number the pull request's number
   * @param head the head commit's SHA
   */
  headHoldsMergeBot(repository: string, number: number, head: string): Promise<boolean>;
  /**
   * The page of changed files of pull request `number` after `cursor`, as GitHub answers it. REJECTS when it cannot be read.
   * @param repository the repository, as `owner/name`
   * @param number the pull request's number
   * @param cursor the cursor of the page before this one
   */
  moreFiles(repository: string, number: number, cursor: string): Promise<unknown>;
}>;

/** `ttlMs` is how long a repository's snapshot is kept (`SNAPSHOT_TTL_MS` when absent; the live check of the stacked retarget keeps none, because it reads what it just changed). */
export type PullSnapshotDependencies = Readonly<{ gh: AsyncGh; now?: () => number; ttlMs?: number }>;

/** What `flowGateOf` is asked besides the repository's reader and name: the pull request and the repository's flow. */
export type FlowGateAsk = { node: PullNode; flow: RepositoryFlow };

/** A clock: the time now, in milliseconds. */
export type Clock = () => number;

/** A repository's snapshot as the cache keeps it, with the pull requests opened since it was taken and when it runs out. */
export type SnapshotEntry = { snapshot: RepositorySnapshot; opened: Map<number, PullNode>; expires: number };

/** The cache of the snapshots of one plugin: what is kept, what is loading, and what is remembered about failures and writes. */
export type SnapshotState = {
  reads: RepositoryReads;
  now: Clock;
  ttlMs: number;
  entries: Map<string, SnapshotEntry>;
  loading: Map<string, Promise<SnapshotEntry | null>>;
  oneLoading: Map<string, Promise<PullRead | null>>;
  dropped: Map<string, number>;
  failedUntil: Map<string, number>;
  notOpen: Map<string, { read: PullRead; until: number }>;
  /** How often each pull request was forgotten: what a read in flight is compared with. */
  forgotten: Map<string, number>;
};

/** The options the snapshot cache is made with. */
export type SnapshotStateOptions = { gh: AsyncGh; now: Clock; ttlMs: number };

/** A pull request that is not in its repository's snapshot, with the snapshot it was looked for in. */
export type UnlistedPullRequest = { repository: string; number: number; entry: SnapshotEntry };

/** The head reading of the merge bot: whether the head holds it, and until when the reading is kept. */
export type HeadBotReading = { holds: boolean; until: number };

/** Starts one read, which answers later. */
export type ReadStarter<T> = () => Promise<T>;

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

/** The checks of a head's rollup as far as they were read, and whether more follow. */
export type RollupSummary = Readonly<{ checks: readonly CheckContextNode[]; cut: boolean }>;

/** The answer a stubbed `gh` gives: its exit status and what it printed. */
export type ScriptedAnswer = { status: number; stdout: string };

/** The arguments of `settleAndForget`: the reads in flight, the key of the read, the read itself, and the read that is current under the key. */
export type SettleOptions<T> = { running: Map<string, Promise<T>>; key: string; load: ReadStarter<T>; currentRead: ReadStarter<T> };

/** GraphQL's answer to one page of the open list, or to the read of one pull request, before the pull requests are checked. */
export type PullsAnswer = { data?: { repository?: { isPrivate?: unknown; bot?: unknown; pullRequest?: unknown; pullRequests?: { nodes?: unknown[]; pageInfo?: PageInfoLike } } } };

/** GraphQL's answer to one page of a pull request's changed files. */
export type FilesAnswer = { data?: { repository?: { pullRequest?: { files?: unknown } } } };
