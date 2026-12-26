/**
 * The types of `trace-ledgers.test.ts`: the fields of a `gh` call ledger line, and the outcomes an ingest run reports.
 */

/** One line of a `gh` call ledger: when the call was made, what it read, what it cost, and the session that made it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a null id writes the call's line with no session column, and an absent id takes the test's default session, so both stay
export type GhCallOptions = { time: string; resource: string; cost: string | number; id?: string | null; };

/** An ingest run's report, as far as its settled wake outcomes go. */
export type OutcomesOfReport = { outcomes?: { failed: string[]; }; };
