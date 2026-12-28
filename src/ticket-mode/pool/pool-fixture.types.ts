import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
import type { CallLedger } from "../outside-calls/call-outcomes.types.ts";
import type { DrainStore } from "../pool-start/pool-drain.types.ts";
import type { PoolDependencies } from "./pool-seams.types.ts";
export type FixtureOptions = Readonly<{
  keys?: readonly string[];
  max?: number;
  hook?: PoolDependencies["hook"];
  now?: () => number;
  /** What the pool's waits resolve on: at once, unless a test changes what a pane shows meanwhile. */
  wait?: PoolDependencies["wait"];
  tickets?: Record<string, unknown>;
  pluginRecord?: string;
  drain?: DrainStore;
  startUpdate?: () => void;
  /** The tracker the pool reads and writes; the in-memory fake's when absent. */
  source?: TicketSource;
  /** The keys planned first, by a planning run of their own on the planning choice (A11-250): the rest are worked as queued. */
  planFirst?: readonly string[];
  /** The description each queued ticket carries, by key; none for a key not named. */
  descriptions?: Readonly<Record<string, string>>;
  /** What the pool reads a restart from (A11-279): one boot and one herdr start that never change, unless a test gives its own. */
  restartReads?: PoolDependencies["restartReads"];
  /** The repositories the host file's `clones` names, by repository name (A11-286): a test that has the board read a real clone names it here. */
  clones?: Readonly<Record<string, string>>;
  /** The directory each run's private `TMPDIR` is made under (A11-279): none, so a run gets none, unless a test names one. */
  privateTmpBase?: string;
  memory?: MemoryFolderPlace;
  /** The ledger of the board's calls the pool reads to tell the network is back (A11-399): one of its own over the pool's clock, so a test records the calls and nothing else does. */
  calls?: CallLedger;
}>;

/** The drain store a test holds in memory: its current value, and what was written to it. */
export type DrainMemory = { current: ReturnType<DrainStore["read"]>; writes: Parameters<DrainStore["write"]>[0][] };

/** The drain store a test holds in memory, as the store and its memory. */
export type MemoryDrain = DrainStore & DrainMemory;

/** What a test queues its tickets with: their keys, the limit, the descriptions, and which are planned first. */
export type QueuedWithOptions = { keys: readonly string[]; max: number; descriptions: Readonly<Record<string, string>>; planFirst: readonly string[] };
