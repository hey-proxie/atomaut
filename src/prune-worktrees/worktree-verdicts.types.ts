import type { WorktreeGit } from "./index.types.ts";

/** The git reader, the clock and the primary checkout whose ignore rules decide what is work, for assessing one worktree. */
export type AssessmentOptions = { git: WorktreeGit; now: number; ignoreAuthority?: string | null; };
