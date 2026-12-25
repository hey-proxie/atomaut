/** One caller's row in the top-callers report: its calls, points, measured reads and failures. */
export type CallerRow = { caller: string; command: string; calls: number; points: number; measured: number; failed: number; };

/** The question a caller report is asked: the account and resource it keeps, and how many rows it shows. */
export type CallerReportScope = { account?: string; resource?: string; limit?: number; };

/** The counts one call adds to a row: its calls, points, measured reads and failures. */
export type CallTally = { calls: number; points: number; measured: number; failed: number; };
