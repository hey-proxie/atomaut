import type { WorktreeGit } from "./worktree-git.ts";
import type { TrackedStatus } from "./dirty-recovery.ts";
/** The git reader, the clock, and the primary checkout whose ignore rules decide what is work, for one entry's recovery. */
export type RecoveryContext = { git: WorktreeGit; now: number; ignoreAuthority: string | null; };
/** The branch, its head commit, its tracked status and the git reader, for recovering a branch's commits. */
export type BranchRecoveryRequest = { branch: string; head: string; status: TrackedStatus; git: WorktreeGit; };
/** Reads a commit hash, or the empty string when there is none. */
export type CommitReader = () => string;
/** The git reader and the primary checkout whose ignore rules decide what is work; both optional. */
export type TrackedStatusOptions = { git?: WorktreeGit; ignoreAuthority?: string | null; };
/** What a tree's tracked and untracked changes add up to, or `unknown` when git could not say. */
export type TrackedStatusReading = { tracked: number; untrackedWork: boolean; ignorable: string[]; intentToAdd: string[]; } | "unknown";
/** The primary checkout whose ignore rules decide what is work, and the git reader. */
export type IgnoredUntrackedRequest = { ignoreAuthority: string | null; git: WorktreeGit; };

/** One tree, the entries its ignore rules name, the primary checkout that decides, and the git reader. */
export type IgnoredIntoRequest = { path: string; ignorable: string[]; ignoreAuthority: string | null; git: WorktreeGit; };
