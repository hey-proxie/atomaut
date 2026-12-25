import type { Claim } from "../../pulls/pr-ownership.types.ts";

/** The answer of a read of work the holder holds: `none` when nothing is at risk, `at-risk` when work exists nowhere else, `unknown` when git would not say. */
export type WorkAtRisk = { state: "none" | "at-risk" | "unknown"; dirty: number; unpushed: number; why?: string; trees?: string[]; };
/** The worktree and branch of a claim, and the home repository they belong to. */
export type WorkTarget = { worktree: string | null; branch: string | null; repo: string; };
/** A branch of a claim, and the home repository it belongs to. */
export type BranchTarget = { branch: string | null; repo: string; };
/** A merged pull request in another tracked repository, read against the claim it belongs to. */
export type MergedPrInOtherRepository = { repoKey: string; head?: string; claimant: Claim; };
/** The inputs of the work a holder holds: its home worktree and branch, and the merged pull request when it is in another repository. */
export type HolderWorkInput = WorkTarget & { merged?: MergedPrInOtherRepository; };
/** A worktree that `git worktree list` names, with its branch (`null` when detached). */
export type Worktree = { path: string; branch: string | null; };
