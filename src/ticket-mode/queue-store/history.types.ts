import type { QueueStore } from "../pool/pool-context.types.ts";

/** The queue the sweep cuts, the file of the CI ledger, and the clock. */
export type HistoryDependencies = Readonly<{ store: Pick<QueueStore, "get" | "set">; ledgerPath: string; now: () => number }>;

/** The sweep that cuts the history nothing reads any more from a queue, once each time it runs. */
export type HistorySweep = () => void;
