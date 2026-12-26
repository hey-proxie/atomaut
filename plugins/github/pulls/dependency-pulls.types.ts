/** A pull request as the snapshot lists it: the fields the dependency read takes, each of any shape until it is checked. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives null for a deleted account, and a node whose query does not ask for the author leaves it out
export type ListedPull = { number?: unknown; title?: unknown; headRefName?: unknown; headRefOid?: unknown; url?: unknown; body?: unknown; author?: { login?: unknown; __typename?: unknown } | null };
