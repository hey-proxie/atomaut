/** The worktree, branch and adopted branch a claim is given. */
export type ClaimDependencies = { worktree?: string; branch?: string; adoptedBranch?: string };

/** What the adoption under test is told about the tree: its owner, head, existence and claim outcome. */
export type AdoptOver = { owner?: string; head?: string; exists?: boolean; claimed?: boolean };

/** The reason a result gives. */
export type ReasonOf = { reason: string };

/** What the target reason is told about the tree: its existence, owner and head. */
export type ReasonOver = {
  owner?: () => string | null;
  exists?: boolean;
  head?: () => string;
};

/** What the implicit-adoption rule is told about the tree: its existence, owner and gone state. */
export type RuleOver = {
  exists?: boolean;
  owner?: () => string | null;
  gone?: () => boolean | null;
};
