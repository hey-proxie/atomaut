import type { StrandedWorktree, WorktreeGit } from "./index.types.ts";
import type { WorktreeEntry } from "../lib/git/worktree-git.types.ts";
/** What a scan of the worktrees found: how many it examined, the stranded ones, and the paths it could not read. */
export type StrandedScan = { examined: number; stranded: StrandedWorktree[]; unreadable: string[]; };
/** How many files a tree's uncommitted changes touch, and the lines they add and take away. */
export type ChangeCounts = { files: number; insertions: number; deletions: number; };

/** The worktree entry, its change counts and the git reader, for one stranded record. */
export type StrandedRecordRequest = { entry: WorktreeEntry; changes: ChangeCounts; git: WorktreeGit; };
