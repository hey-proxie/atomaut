/** The options a test brief is built with; each one is optional. */
export type RowOptions = { act?: boolean; options?: number };

/** What one watcher pass sent, where its ledger is, and how to read that ledger. */
export type WatchedRun = { sent: any; path: string; ledger: () => any };
