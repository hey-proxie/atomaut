import type { defaultRun } from "./claim-runners-and-vocabulary.ts";

/** Whether a worktree is clean: clean, or dirty with the files that make it so. */
export type WorktreeStatus = { clean: true; } | { clean: false; files: string[]; };

/** The optional command runner of a read. */
export type WorktreeRunOptions = { run?: typeof defaultRun; };

/** How a claim takes its branch: a new one, a leftover recreated (with its tip), or this row's own work adopted. */
export type BranchTaking = { how: "new"; } | { how: "replaced"; tip: string; } | { how: "adopted"; };

/** The options of a git ref check: the exit status that means the ref is absent, and what is asked about. */
export type RefExistsOptions = { absentStatus: number; what: string; };

/** An exit status a failed command carries, when it carries one. */
export type ExitStatusCarrier = { status?: unknown };

/** A local branch as read: absent, free to recreate (with its tip), or held and not free (with the reason). */
export type LocalBranchReading = { exists: false; } | { exists: true; free: true; tip: string; } | { exists: true; free: false; held: boolean; why: string; };

/** Whether a local branch is merged into `origin/main`, or not, and why not. */
export type MergeReading = { merged: true; } | { merged: false; why: string; };

/** Whether a branch is checked out in a worktree, with the path when one is known, and why it cannot be told. */
export type Holding = { held: false; } | { held: true; path?: string; why: string; };

/** The worktree listing of a checkout: its text, or the reason git could not give one. */
export type HolderListing = { listing: string; } | { why: string; };

/** The claim's target: its branch, its worktree, the row, and the session that adopts or claims it. */
export type WorktreeTarget = { branch: string; worktree: string; issueNumber: number; adopt?: string; mySession?: string; };

/** The reads a target check makes: the runner, whether a path exists, and who stamped a worktree. */
export type WorktreeTargetReads = { run?: typeof defaultRun; exists?: (path: string) => boolean; owner?: (worktree: string) => string | null; };

/** A worktree that already exists, with its branch, the session stamped on it, and the claimant. */
export type ExistingTree = { worktree: string; branch: string; who: string | null; mySession?: string; };

/** A local branch of the claim's name that is taken, with the row and what reading of it was made. */
export type TakenLocalBranch = { branch: string; issueNumber: number; local: { held: boolean; why: string; }; };

/** The adoption a claim asks for: its branch, its worktree and the session it adopts. */
export type AdoptionTarget = { branch: string; worktree: string; adopt: string; };

/** The reads an adoption makes: the runner, whether a path exists, and who stamped a worktree. */
export type AdoptionReads = { run: typeof defaultRun; exists: (path: string) => boolean; owner: (worktree: string) => string | null; };

/** A worktree whose stamp is not the session the claim adopts. */
export type WrongStamp = { worktree: string; adopt: string; who: string | null; };

/** A worktree and the branch a claim names for it. */
export type TreeOnBranch = { worktree: string; branch: string; };

/** The facts a claimant's own tree is judged on for its refusal remedy. */
export type OwnTreeFacts = { worktree: string; branch: string; who: string | null; mySession?: string; };

/** A tree and the branch it is judged on; the branch is optional, and the one checked out is read when none is given. */
export type TreeToJudge = { worktree: string; branch?: string; };

/** Whether a tree is provably losing nothing: clean, or unclean with the reason. */
export type Cleanliness = { clean: true; } | { clean: false; why: string; };

/** A reader of git's output in one worktree. */
export type GitReader = (...arguments_: string[]) => string;

/** The git reader and the runner an unpushed-commits check reads through. */
export type UnpushedReads = { git: GitReader; run: typeof defaultRun; };
