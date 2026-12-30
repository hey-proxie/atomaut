import type { defaultRun } from "../claim-runners-and-vocabulary.ts";

/** How a claim takes its branch: a new one, a leftover recreated (with its tip), or this row's own work adopted. */
export type BranchTaking = { how: "new"; } | { how: "replaced"; tip: string; } | { how: "adopted"; };

/** The claim's target: its branch, its worktree, the row, and the session that adopts or claims it. */
export type WorktreeTarget = { branch: string; worktree: string; issueNumber: number; adopt?: string; mySession?: string; };

/** The reads a target check makes: the runner, whether a path exists, and who stamped a worktree. */
export type WorktreeTargetReads = { run?: typeof defaultRun; exists?: (path: string) => boolean; owner?: (worktree: string) => string | null; };

/** A worktree that already exists, with its branch, the session stamped on it, and the claimant. */
export type ExistingTree = { worktree: string; branch: string; who: string | null; mySession?: string; };

/** A local branch of the claim's name that is taken, with the row and what reading of it was made. */
export type TakenLocalBranch = { branch: string; issueNumber: number; local: { held: boolean; why: string; }; };
