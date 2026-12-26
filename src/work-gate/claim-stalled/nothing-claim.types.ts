/** The branch and worktree a claim names, either of which may be absent. */
export type ClaimTargets = { branch?: string; worktree?: string };

/** A holder's nudge memory: when it was nudged. */
export type NudgedMemory = { nudgedAt: number };
