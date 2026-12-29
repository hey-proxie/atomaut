import type { PullMerge } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { SettledPulls } from "./outcome-file.types.ts";

/** What the pass remembers between refreshes, in memory: when each open pull request was last asked about, when each closed pull request closed, the lists last written or found in each run's file, and the end of the last pass's writes, which the next waits for. */
export type Memory = Readonly<{ askedAt: Map<string, number>; closedTimes: Map<string, string | null>; written: Map<string, string>; turns: { last: Promise<unknown> } }>;

/** The reads one pass may still make: taking one counts it, and says whether it may. */
export type ReadBudget = Readonly<{ take: () => boolean }>;

/** What a pass works on: the pool, what it remembers, and its budget. */
export type Pass = Readonly<{ ctx: PoolContext; memory: Memory; budget: ReadBudget }>;

/** A pull request of a run: the ticket's key and the pull request's address. */
export type Pull = Readonly<{ key: string; url: string }>;

/** A pull request the host read as ended, to record: where, what it read, and the time of the record. */
export type Ended = Readonly<{ pull: Pull; read: PullMerge; at: number }>;

/** A finished run, the lists its outcome file is to carry, and their JSON, which is what the pass remembers. */
export type DueLists = Readonly<{ entry: Entry; settled: SettledPulls; lists: string }>;
