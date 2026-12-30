import type { StackBase } from "../pull-status-and-notes/blocker-stacking.types.ts";

/**
 * The run a queued run was started stacked on because their files overlap (A11-374), recorded as the start is decided: the base's key, its repository, its branch, the commit the branch was at (`head`, null before it was read) and its first open pull request there (`url`),
 * which together let the base pass for a blocker the run stacks on (`stackBlockersOf`). `shared` is the first file the two share, null where the run claimed its whole repository, which the card says. `others` are the other runs it overlaps
 * that it could have stacked on, which the brief names.
 */
export type OverlapStackRecord = Readonly<{
  key: string; repo: string; branch: string; head: string | null; url: string | null; shared: string | null;
  others: readonly Readonly<{ key: string; branch: string }>[];
}>;

/** What a queued run starts stacked on: the run it stacks on, and the other runs it overlaps that it could have stacked on instead. */
export type OverlapStack = Readonly<{ base: StackBase; others: readonly StackBase[]; shared: string | null }>;
