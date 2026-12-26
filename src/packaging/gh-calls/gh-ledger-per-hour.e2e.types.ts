/** The types of gh-ledger-per-hour.e2e.test.ts. */

/** The fields a counted ledger line is written from: its time, the counter it read, the window's reset and the cost it reported. */
export type CountedLineFields = { time: string; used: number; reset: number; cost: string };
