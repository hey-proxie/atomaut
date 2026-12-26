/** A refused claim: that it did not claim, and why. */
export type RefusedClaim = { claimed: false; reason: string };

/** The reason a worktree's cleanliness could not be decided, when the reading gives one. */
export type WorktreeWhy = { why?: string };

/** The reason a worktree's cleanliness could not be decided. */
export type WhyOf = { why: string };

/** The state an implicit adoption is decided from: whether the tree is clean, whether its holder is gone, and its owner. */
export type ImplicitAdoptRule = {
  clean?: boolean;
  gone?: boolean;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out takes the case's own session, and `null` is an unstamped tree (worktreeOwner), which the test passes
  owner?: string | null;
};
