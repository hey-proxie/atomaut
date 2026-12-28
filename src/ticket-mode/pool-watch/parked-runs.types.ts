import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** WatchOneParkedPr. */
export type WatchOneParkedPr = Readonly<{ context: PoolContext; entry: Entry; text: string | null; status: ReadonlyMap<string, string>; quick: boolean; }>;

/** The run name and whether a quick look reads it. */
export type UnparkedRunInput = Readonly<{ name: string; quick: boolean }>;

/** What was read of a run's outcome file: the run's ticket, when it had finished as the read began, and the text written since, or null. */
export type OutcomeRead = Readonly<{ key: string; finishedAt: number | undefined; text: string | null }>;

/** A run as the queue holds it after its outcome file was read, with that text. */
export type ReadRun = Readonly<{ entry: Entry; text: string | null }>;

/** Which runs a watch keeps. */
export type RunFilter = (entry: Entry) => boolean;
