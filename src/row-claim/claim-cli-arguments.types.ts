/** The values the claim's flags carry, each `undefined` when its flag is not given. */
export type ClaimFlagValues = { branch?: string; worktree?: string; blockedBy?: string; adoptFlag?: string };

/** The row a claim takes, and the session that takes it. */
export type TakenRow = { issueNumber: number; mySession: string };

/** The fields of the one-line summary of a claim: the branch, the tree, and what was adopted, replaced or installed. */
export type ClaimLineRecord = { branch?: string; worktree?: string; adopt?: string; replacedTip?: string; install?: string; key?: string };
