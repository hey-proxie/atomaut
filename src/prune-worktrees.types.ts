import type { claimRefusal, recordRemoval, rowsClosed } from "./worktree/worktree-removal.ts";
import type { TicketHold } from "./ticket-mode/worktree-ready/worktree-hold.types.ts";
import type { PruneReport, Recovery, ReportedWorktree } from "./prune-worktrees/prune-types.ts";
import type { OpenPulls } from "./prune-worktrees/prune-types.ts";
import type { WorktreeGit } from "./prune-worktrees/worktree-git.ts";

/** The run's seams: git, the removal, the clock and the policies that decide what a dirty tree, an open PR or a ticket may hold. */
export type PruneDependencies = {
  git?: WorktreeGit; remove?: (path: string, dependencies: { git: WorktreeGit; }) => void;
  now?: number; dryRun?: boolean; hash?: (file: string) => string; claim?: typeof claimRefusal;
  record?: typeof recordRemoval; rowsClosed?: typeof rowsClosed; maxRemovals?: number; pauseMs?: number;
  pause?: (ms: number) => void; removeByRef?: boolean; holdOpenPr?: boolean; openPulls?: () => OpenPulls; ticketHold?: TicketHold;
};

/** The report the run fills and the primary tree's path, both read once for the whole run. */
export type PruneStart = { primaryPath: string | null; report: PruneReport; };

/** The options of one listing or pruning run: whether nothing is removed, and the git, the output and the pause it uses. */
export type PruneAndReportOptions = {
  dryRun: boolean; git?: WorktreeGit; write?: (text: string) => void; pause?: (ms: number) => void;
};

/** What a tree's recovery and its bucketing decide: the recovery a dirty tree needs, and whether the tree ends here. */
export type RecoveryOrBucket = { recovery: Recovery | null; stop: boolean; };

/** A tree the run is about to remove: the tree as the report names it, the paths to clear first, and its recovery. */
export type RemovalRequest = { reported: ReportedWorktree; ignorable: string[]; recovery: Recovery | null; };
