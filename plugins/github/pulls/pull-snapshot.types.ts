import type { AsyncGh } from "../index.types.ts";
import type { AuthoredNode, BaseRefNode, CommentEntryNode, CommitNode, LabelNode, NodeConnection, ReviewEntryNode, ThreadNode, TimelineNode } from "./pull-node.types.ts";
import type { RepositoryReads } from "./pull-snapshot/reads.types.ts";
import type { Spend } from "./pull-snapshot/spend.types.ts";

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
  reviewDecision: string | null;
  lastEditedAt: string | null;
  mergeQueueEntry: { state?: string; position?: number } | null;
  autoMergeRequest: { enabledAt?: string } | null;
  baseRef: BaseRefNode | null;
  rollupCut?: string;
};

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
  /** Forgets what is held of pull request `number` of `repository`, and keeps a read of it in flight from being kept: the next read of it asks for it alone. `options.fromEvent` says an event named it, which is left to the list while the spend is tight (`options`). */
  forget(repository: string, number: number, options?: Readonly<{ fromEvent?: boolean }>): void;
  /**
   * Whether the head `head` of pull request `number` holds the merge bot (`merge-flow/merge-flow/merge-bot.ts`): read once per head.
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

/** `ttlMs` is how long a repository's snapshot is kept (by what is left to spend and whether events arrive when absent, `listLifeOf`; the live check of the stacked retarget keeps none, because it reads what it just changed). */
export type PullSnapshotDependencies = Readonly<{ gh: AsyncGh; now?: () => number; ttlMs?: number }>;

/** A clock: the time now, in milliseconds. */
export type Clock = () => number;

/** A repository's snapshot as the cache keeps it, with the pull requests opened since it was taken. */
export type SnapshotEntry = { snapshot: RepositorySnapshot; opened: Map<number, PullNode> };

/** The cache of the snapshots of one plugin: what is kept, what is loading, and what is remembered about failures and writes. */
export type SnapshotState = {
  reads: RepositoryReads;
  now: Clock;
  ttlMs: number | undefined;
  spend: Spend;
  entries: Map<string, SnapshotEntry>;
  loading: Map<string, Promise<SnapshotEntry | null>>;
  oneLoading: Map<string, Promise<PullRead | null>>;
  dropped: Map<string, number>;
  failedUntil: Map<string, number>;
  notOpen: Map<string, { read: PullRead; until: number }>;
  /** How often each pull request was forgotten: what a read in flight is compared with. */
  forgotten: Map<string, number>;
  /** The pull requests to read alone, each with the `forgotten` count it was marked at. */
  stale: Map<string, number>;
  /** When an event of each repository last arrived (ms). */
  heard: Map<string, number>;
};

/** The options the snapshot cache is made with. */
export type SnapshotStateOptions = { gh: AsyncGh; now: Clock; ttlMs: number | undefined };

/** A list as it was read, the marks taken before the read, and whether a write overtook it. */
export type LoadedList = { snapshot: RepositorySnapshot; covered: [string, number][]; isWritten: boolean };

/** A pull request to forget, and whether an event named it. */
export type ForgottenPull = { repository: string; number: number; isFromEvent: boolean };

/** A read of one marked pull request, with the list it was looked for in and the mark it was made for. */
export type SingleRead = { repository: string; number: number; read: PullRead; entry: SnapshotEntry; mark: number | undefined };

/** A pull request read alone, to be placed in its repository's snapshot. */
export type PlacedRead = { key: string; number: number; read: PullRead };

/** A pull request that is not in its repository's snapshot, with the snapshot it was looked for in. */
export type UnlistedPullRequest = { repository: string; number: number; entry: SnapshotEntry };

/** The answer a stubbed `gh` gives: its exit status and what it printed. */
export type ScriptedAnswer = { status: number; stdout: string };
