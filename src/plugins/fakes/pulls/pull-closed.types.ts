/** The part of a fake pull request that says whether it was closed: its `closedAt`, when it has one. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a seeder that lays an untyped object over a fake pull request can give null, and a pull request never closed leaves it out
export type PullClosedFacts = { closedAt?: string | null };
