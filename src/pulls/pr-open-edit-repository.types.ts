import type { BranchPullsReader } from "../ticket-mode/pull-opening/stacked-base-check.types.ts";

/** What a test of an `edit` sets: its further arguments, the tree, the named pull request's head, the branch's pull requests and the body. */
export type EditOverrides = {
  flags?: readonly string[]; git?: (arguments_: string[]) => string; ref?: string; oid?: string; branchPulls?: BranchPullsReader; body?: string;
};
