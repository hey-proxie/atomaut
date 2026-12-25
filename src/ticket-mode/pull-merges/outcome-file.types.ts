import type { ClosedPull, MergedPull } from "../ticket-source/outcome.types.ts";

/** The pull requests of a run that have ended, as the outcome file lists them. */
export type SettledPulls = Readonly<{ merged: readonly MergedPull[]; closed: readonly ClosedPull[] }>;

/** What is known of when each closed pull request closed, by address: a time (ISO), or null when the host did not say. A pull request not in the record has not been asked. */
export type ClosedTimes = ReadonlyMap<string, string | null>;

/** One pull request of a run that ended: merged, or closed unmerged. */
export type EndedPull = Readonly<{ merged: MergedPull } | { closed: ClosedPull }>;
