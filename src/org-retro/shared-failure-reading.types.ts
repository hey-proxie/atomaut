/** One red PR the gate held for a shared-failure incident and then released, at the release line's time. */
export type SharedFailureWake = { subject: string; at: number };

/** One shared-failure incident row closed as "not the same failure", at its closing time. */
export type NotSameFailureClosure = { number: number; closedAt: number };

/** The two counts the report prints. `null` is a read nobody could make (`unknown`, never 0). */
export type SharedFailures = { wakes: SharedFailureWake[] | null; notSameFailure: NotSameFailureClosure[] | null };

/** A closed row as the closure read takes it: its number, its closing time (text) and its comments. */
export type ClosedFailureRow = { number: number; closedAt?: string | null; comments?: { body?: string; }[]; };

/** The held PRs not yet released, and the wakes counted so far, while a window's lines are read. */
export type ReleaseTally = { held: Set<string>; wakes: SharedFailureWake[]; };
