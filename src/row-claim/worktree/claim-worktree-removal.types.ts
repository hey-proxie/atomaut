import type { claimRefusal, recordRemoval } from "../../worktree/worktree-removal.ts";
import type { DetachedTree } from "../../worktree/worktree-removal-log.types.ts";
import type { defaultRun } from "../claim-runners-and-vocabulary.ts";
import type { recordPredecessorGone, removeClaimedWorktree } from "./claim-worktree-removal.ts";

/** The branch and worktree a claim recorded: either may be null when the claim named no such object. */
export type RecordedWorktree = { branch: string | null; worktree: string | null; nothing?: true; };

/** What a decline removes or keeps: the recorded worktree and what the decline asserts about it and its session. */
export type DeclineWorktreeInputs = {
  recorded: RecordedWorktree; keepWorktree: boolean; predecessorGone: boolean; mySession: string;
  run: typeof defaultRun; landed: string[]; recordGone: typeof recordPredecessorGone; removeWorktree: typeof removeClaimedWorktree;
};

/** What keeping a recorded worktree on a decline takes: the landed writes, the assertion, the record writer and the session. */
export type KeepWorktreeInputs = { landed: string[]; predecessorGone: boolean; recordGone: typeof recordPredecessorGone; mySession: string; };

/** A decline that was refused, with the reason it was refused. */
export type DeclineRefusal = { declined: false; reason: string; };

/** Where the predecessor-gone record is kept: the wake ledger it sits beside. */
export type PredecessorGoneOptions = { ledgerPath?: string; };

/** The outcome of removing a worktree: removed, or refused with the reason and the files that blocked it. */
export type Removal = { removed: true; } | { removed: false; reason: string; files?: string[]; };

/** The reads and writes a removal makes, all optional. */
export type RemovalOptions = {
  run?: typeof defaultRun; hash?: (file: string) => string; session?: string; branch?: string;
  claim?: typeof claimRefusal; record?: typeof recordRemoval;
};

/** What a removal is checked with: the reads it runs, the claim check and the session declining the row. */
export type RemovalCheckInputs = {
  run: typeof defaultRun; hash?: (file: string) => string; session?: string; branch: string | null; claim: typeof claimRefusal;
};

/** One line of the removal log: the worktree, its branch, the caller and the reason. */
export type RemovalLine = { path: string; branch: string | DetachedTree; caller: string; reason: string; };

/** What a logged removal is written with: the reads and writes it makes, the declining session and the branch. */
export type LoggedRemovalInputs = {
  run: typeof defaultRun; session?: string; branch: string | null; record: typeof recordRemoval;
};
