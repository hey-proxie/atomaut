import type { Recovery, WorktreeGit } from "./index.types.ts";
/** What one salvage pin is made for: the tree, its recovery, the git reader, the epoch, the name and the pattern that finds its own refs. */
export type SalvageRequest = { worktreePath: string; recovery: Recovery; git: WorktreeGit; epoch: number; name: string; mine: RegExp; };
/** Where a tree's work was pinned (its refs and its edits), or why it could not be. */
export type SalvageResult = { refs: string[]; edits: string; } | { reason: string; };
/** The recovery, the git reader and the clock a dirty tree is salvaged with. */
export type SalvageContext = { recovery: Recovery; git: WorktreeGit; now: number; };
/** The ref the detached head was pinned under, or why it could not be. */
export type HeadPinOutcome = { ref: string; } | { reason: string; };
/** The ref the staged work was pinned under, null when nothing is staged, or why it could not be pinned. */
export type StagedPinOutcome = { ref: string | null; } | { reason: string; };
/** The epoch, the name, and the pattern that finds a tree's own salvage refs. */
export type SalvageNames = { epoch: number; name: string; mine: RegExp; };
/** A commit and the head it is compared with, when looking for a pin of the same tree. */
export type SameTreeQuery = { commit: string; head: string; };

/** A ref to create, the commit it points at, and the git reader that creates it. */
export type PinRequest = { ref: string; sha: string; git: WorktreeGit; };
