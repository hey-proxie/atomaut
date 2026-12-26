import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** WatchOneParkedPr. */
export type WatchOneParkedPr = Readonly<{ context: PoolContext; entry: Entry; status: ReadonlyMap<string, string>; watched: Set<string>; quick: boolean; }>;

/** The run name and whether a quick look reads it. */
export type UnparkedRunInput = Readonly<{ name: string; quick: boolean }>;
