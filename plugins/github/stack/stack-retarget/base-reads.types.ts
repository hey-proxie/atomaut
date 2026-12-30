/** A pull request whose head is the base branch: its state, and the commit its head was at. */
export type HeadPull = Readonly<{ state: string; oid: string }>;

/** A pull request's base and state, as `gh pr view` gives them. */
export type PullBaseAndState = { base: string; state: string };

/** A row of `gh pr list` read for a base: the state of the pull request and the commit its head was at. */
export type PullHeadRow = { state: string; headRefOid: string };
