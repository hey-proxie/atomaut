import type { OfferClock } from "./causes-shared.types.ts";
import type { WaitFacts } from "../holds/wait-condition.ts";
import type { worktreeOwner } from "../worktree/worktree-owner.ts";
import type { Yielding } from "./vocabulary.types.ts";

/** A claimed row with the files its Region holds. */
export interface ClaimedRegion {
  number: number;
  files: string[];
}

/** An open pull request with the files it changes, the rows it closes, and whether it is held. */
export interface OpenPullRequest {
  number: number;
  files: string[];
  changedFiles: number;
  closes?: number[];
  held?: boolean;
}

/** An open pull request, as far as the rows it closes go. */
export interface ClosingPullRequest {
  closes?: number[];
}

/** Answers "what blocks this row", from the `blockedBy` the gate already holds; `null` for a row it has not read. */
export type BlockersOf = (row: number) => number[] | null;

/** The seams of the Region read: the tree the Region paths are read against, and how blockers are asked. */
export interface RegionReadOptions {
  rootFiles?: Set<string>;
  blockersOf?: BlockersOf;
}

/** The seams of the overlap with claimed rows: the Region read's, and the open pull requests to compare with. */
export interface ClaimedOverlapOptions extends RegionReadOptions {
  openPrs?: ClosingPullRequest[];
}

/** The overlap options, with the chairman's verified rows. */
export interface OverlapOptions extends ClaimedOverlapOptions {
  chairmanRows?: ReadonlySet<number>;
}

/** What the overlap check is run on: the open pull requests, the claimed rows and the options. */
export interface OverlapInputs {
  prFiles: OpenPullRequest[];
  claimed: ClaimedRegion[];
  options: OverlapOptions;
}

/** The verdict on one row: why it is refused, and the holders a chairman's row may walk past. */
export interface OverlapVerdict {
  reason: string | null;
  yielded: Yielding["holders"];
}

/** A claim's refusal streak for one row: the refusal and how many ticks running it has repeated. */
export interface RefusalStreak {
  reason: string;
  ticks: number;
}

/** The refusal streaks by row. */
export type RefusalStreaks = Record<string, RefusalStreak>;

/** The seams a claim's refusal is read with: the existence check and the worktree's owner reader. */
export interface ClaimSeams {
  exists?: (path: string) => boolean;
  owner?: typeof worktreeOwner;
}

/** The options of `claimRefusalStreaksNow`: the directories, the log, and the seams. */
export interface RefusalStreakOptions extends ClaimSeams {
  stateDir?: string;
  worktreesDir?: string;
  log?: (line: string) => void;
}

/** The inputs of one tick's streak update. */
export interface StreaksAfterTickOptions {
  offerable: ReadyRow[];
  stateDir: string;
  worktreesDir: string;
  seams: ClaimSeams;
}

/** The inputs of one tick's refusal readings. */
export interface ReadingsOfOptions {
  worktreesDir: string;
  kept: KeptTrees;
  seams: ClaimSeams;
}

/** A tree a release kept for a row. */
export interface KeptTree {
  worktree?: string;
}

/** The trees a release kept, by row number. */
export type KeptTrees = Record<string, KeptTree>;

/** The row a claim refusal is read for: its number, and the key of its repository when it is keyed. */
export interface ClaimRow {
  number: number;
  repoKey?: string;
}

/** The options of `claimRefusalOf`: the trees' directory, the kept trees, and the seams. */
export interface ClaimRefusalOptions {
  worktreesDir: string;
  kept?: KeptTrees;
  exists?: (path: string) => boolean;
  owner?: typeof worktreeOwner;
}

/** The options of `partitionUnclaimed`: each read the offer is judged against, all optional. */
export interface PartitionOptions {
  rootFiles?: Set<string>;
  openRows?: any[] | null;
  rowBranches?: { branch: string; head: string; row: number; }[] | null;
  branchPrs?: { branch: string; number: number; state: string; }[] | null;
  clock?: OfferClock;
  chairmanRows?: ReadonlySet<number>;
  waitFacts?: WaitFacts | null;
}

/** A row that was shelved, with the lane owner and why. */
export interface ShelvedRow {
  number: number;
  owner: string | null;
  reason: string;
}

/** The ledger a partition is built into. */
export interface PartitionLedger {
  offerable: ReadyRow[];
  blocked: ShelvedRow[];
  yielding: Yielding[];
}

/** What `partitionUnclaimed` returns: the offerable rows, the shelved ones, and the holders a chairman's row yields. */
export interface UnclaimedPartition {
  offerable: any[];
  blocked: ShelvedRow[];
  yielding: Yielding[];
}

/** A Ready row as the claim gate reads it. */
export interface ReadyRow {
  number: number;
  repoKey?: string;
  body?: string;
  labels?: ({ name?: string; } | string)[];
  blockedBy?: { nodes?: { number?: number; state?: string; }[]; };
  comments?: { body?: string; }[];
}

