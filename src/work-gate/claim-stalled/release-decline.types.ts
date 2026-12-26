/** The worktree, branch and adopted branch a claim is given. */
export type ClaimDependencies = { worktree?: string; branch?: string; adoptedBranch?: string };

/** What the adoption under test is told about the tree: its owner, head, existence and claim outcome. */
export type AdoptOver = { owner?: string; head?: string; exists?: boolean; claimed?: boolean };

/** The reason a result gives. */
export type ReasonOf = { reason: string };

/** What the target reason is told about the tree: its existence, owner and head. */
export type ReasonOver = {
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out takes the case's own session, and `null` is an unstamped tree (worktreeOwner), which the test passes
  owner?: string | null;
  exists?: boolean;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out is the row's branch, and `null` is a detached tree, which the test passes
  head?: string | null;
};

/** What the implicit-adoption rule is told about the tree: its existence, owner and gone state. */
export type RuleOver = {
  exists?: boolean;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out takes the case's own session, and `null` is an unstamped tree (worktreeOwner), which the test passes
  owner?: string | null;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out is a predecessor confirmed gone, and `null` is liveness that cannot be told (predecessorGoneReading), which the test passes
  gone?: boolean | null;
};
