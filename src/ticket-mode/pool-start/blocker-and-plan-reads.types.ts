import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The tracker's project summaries, by ticket key. */
export type ProjectSummaries = NonNullable<TicketSource["projectSummaries"]>;

/** The tracker's read of the blockers of some tickets. */
export type BlockersAsk = NonNullable<TicketSource["blockers"]>;

/** A blocker with the branch it is worked on, which its head can be read from. */
export type BranchedBlocker = Blocker & Readonly<{ branch: string }>;

/** The read of the head commit of one blocker's branch: its key and its head, or null when it has none. */
export type HeadRead = Promise<readonly [string, string | null]>;

/** The head reads of one queued run's blockers. */
export type HeadReads = Readonly<{ entry: Entry; reads: HeadRead[] }>;

/** The paths a plan declares, and the paths of each of its steps. */
export type PlanPaths = { paths: string[]; stepPaths: Record<string, string[]> };

/** The answer to one read of blockers: the keys it asked for, and what was found or the failure. */
export type BlockerAnswer = Readonly<{ keys: readonly string[]; found: ReadonlyMap<string, readonly Blocker[]> }> | Readonly<{ keys: readonly string[]; failure: string }>;

/** The blockers that were found and the reads that failed, each by ticket key. */
export type BlockerSettlement = { found: Map<string, readonly Blocker[]>; failed: Map<string, string> };

/** A head read that failed: the run, the blocker whose branch it read, and the error. */
export type HeadFailure = Readonly<{ entry: Entry; blocker: BranchedBlocker; error: unknown }>;

/** Notes a head read that failed, once per run. */
export type HeadNote = (failure: HeadFailure) => void;

/** What the project repositories are read from: the runs, the ticket keys, the summaries read, and the clones held. */
export type ProjectRepositoryArguments = Readonly<{ entries: readonly Entry[]; keys: readonly string[]; summaries: ReadonlyMap<string, string | null> | undefined; clones: readonly string[] }>;

/** What the head reads of a run are made from: the pool, the run, its keys and the note of a failed read. */
export type HeadReadsArguments = Readonly<{ context: PoolContext; entry: Entry; keys: readonly string[]; noteFailure: HeadNote }>;

/** One head read: the pool, the run, its clone, the blocker and the note of a failed read. */
export type HeadReadArguments = Readonly<{ context: PoolContext; entry: Entry; clone: string; blocker: BranchedBlocker; noteFailure: HeadNote }>;
