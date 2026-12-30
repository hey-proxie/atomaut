import type { ReviewDiff } from "../review-diff.types.ts";
import type { ReviewRefusal } from "../review-tree/review-checkout.types.ts";
import type { GitAsync } from "../reviewer-start-async.types.ts";

/** The pull request whose review diff is worked out, with the branches it is against. */
export type ReviewDiffRequest = { pr: number; session: string; base: string; head: string; git?: GitAsync; repoRoot?: string; };

/** A review diff, or the refusal to work it out. */
export type ReviewDiffAnswer = ReviewDiff | ReviewRefusal;

/** The base branch fetched into its private ref, and the head diffed against it, in a clone. */
export type DiffAgainstBase = { git: GitAsync; repoRoot: string; ref: string; base: string; head: string; };
