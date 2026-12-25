/** One query's row in the top-queries report: its calls, points, measured reads and failures. */
export type QueryRow = { query: string; calls: number; points: number; measured: number; failed: number; };

/** The account and time window a query report keeps, when given. */
export type QueryWindowScope = { account?: string; since?: number; until?: number; };

/** The options of the query report: the account and resource, the row limit, and the time window in milliseconds. */
export type QueryReportOptions = { account?: string; resource?: string; limit?: number; since?: number; until?: number; };

/** The question a query row is asked: its account, its resource, and the time window it must fall in. */
export type QueryAsk = { account?: string; resource: string; since: number; until: number; };
