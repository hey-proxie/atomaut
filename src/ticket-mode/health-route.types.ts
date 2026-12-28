import type { GithubCallCounts } from "../plugins/contracts/call-counts.types.ts";
import type { BoardLoadView } from "./board-load/board-load.types.ts";
import type { EventSourceRow } from "./change-hints/event-source.types.ts";
import type { BlockingSite } from "./instance-health/blocking-ledger.types.ts";
import type { HealthFigures } from "./instance-health/health-figures.ts";
import type { MeasuredFigures } from "./instance-health/health-figures.types.ts";
import type { LoopMonitorDependencies, LoopReading } from "./instance-health/loop-delay.types.ts";
import type { WatchdogView } from "./instance-health/watchdog-record.types.ts";
import type { HoldRecord } from "./loop-holds/loop-holds.types.ts";
import type { CallFigures, CallLedger } from "./outside-calls/call-outcomes.types.ts";
import type { RollingCount } from "./outside-calls/rolling-count.types.ts";
import type { BoardSnapshot } from "./thread-messages.types.ts";

/**
 * The board thread's health: its loop's reading as `board`, the call sites that held it the longest in total, the worst first, and what it measured for the rolling figures (`measured`, A11-363): its loop over the last
 * hour, the synchronous holds of the last hour and the calls to Linear and GitHub; and the code host's own count of its calls to GitHub (`githubCalls`, A11-365, null for a host that counts none); and the board's own load (`load`, HEY-274), absent when nothing measures it. Its snapshot carries all of it.
 */
export type HealthView = Readonly<{ loop: Readonly<{ board: LoopReading }>; blocking: readonly BlockingSite[]; measured: MeasuredFigures; githubCalls: GithubCallCounts | null; load?: BoardLoadView }>;

/** What the rolling figures are counted from besides the loop and the ledger: the synchronous holds, the calls, and the holds of the thread itself (HEY-490). */
export type FigureSources = Readonly<{ holds: Pick<RollingCount, "total">; calls: Pick<CallLedger, "figures">; loopHolds?: Pick<HoldRecord, "figures"> }>;

/** Reads the code host's count of its calls to GitHub, or null for a host that counts none. */
export type GithubCallsReader = () => GithubCallCounts | null;

/** What `startHealth` returns: the health view's reader, and the hook that tells it the code host's count of its calls. */
export type HealthReader = Readonly<{ view: () => HealthView; counting: (reader: GithubCallsReader) => void }>;

/** The inputs of `healthView` besides the monitor and the ledger: the figures' sources, and the code host's count of its calls. */
export type HealthViewOptions = { sources: FigureSources; githubCalls?: GithubCallsReader };

/** Reads the clock, in ms since the epoch. */
export type MillisClock = () => number;

/** Reads a value, which `memoOver` keeps for a while. */
export type ValueReader<T> = () => T;

/** A reading and the time it was taken, in ms since the epoch, as `memoOver` keeps it. */
export type KeptReading<T> = Readonly<{ at: number; value: T }>;

/** Says one line of the instance's output. */
export type LineSink = (line: string) => void;

/** The synchronous spawns the request thread has made, and whether it has started answering. */
export type RequestSpawnCount = { answering: boolean; syncCalls: number };

/** What `startRequestHealth` returns: the hook that the request thread calls once it listens, and the view it serves. */
export type RequestHealthHandle = Readonly<{ listening: () => void; view: () => RequestHealthView }>;

/** The inputs of `requestHealthView` besides the request thread's loop reading and the latest snapshot. */
export type RequestHealthOptions = { now: number; syncCalls: number; watchdog?: WatchdogView; pageCalls?: CallFigures };

/** What the instance's `/api/health` answers: both threads' loop readings, how old the board thread's snapshot is, the spawns that held the board thread, and the request thread's own. */
export type RequestHealthView = Readonly<{
  /** The request thread's delay is how long a request waits, since it answers every read. The board thread's delay is how long background work holds the board, since it runs the pool and every sweep. */
  loop: Readonly<{ requests: LoopReading; board: LoopReading }>;
  /** How old the board thread's snapshot is. It rises while the board thread is held, since the snapshot comes from there. */
  boardSnapshotAgeMs: number;
  blocking: readonly BlockingSite[];
  /** The synchronous spawns on the request thread since it listened, which should be none. */
  requestThreadSyncCalls: number;
  /** The rolling figures (A11-363), as the board thread worked them out when it posted its snapshot; `boardSnapshotAgeMs` is how old they are. Null before the first snapshot that carries them. */
  figures: HealthFigures | null;
  /** The watchdog's record (A11-363): the restarts it has made and the reasons, or null when it has none on record. */
  watchdog: WatchdogView | null;
  /** The code host's count of its calls to GitHub (A11-365), null for a host that counts none. The board thread holds the code host, so the count is its own. */
  githubCalls: GithubCallCounts | null;
  /** The board's own load (HEY-274): what it wrote and the longest its loop was held in each of the last minutes, and its share of the host's disk and CPU. Null before a snapshot that carries it. */
  load: BoardLoadView | null;
  /** Each repository's source of GitHub changes and why (HEY-287). Null before a snapshot that carries them. */
  eventSources: readonly EventSourceRow[] | null;
}>;

/** The latest snapshot as the request thread holds it, and when it came, in ms since the epoch. */
export type LatestSnapshot = Readonly<{ snapshot: Pick<BoardSnapshot, "loop" | "blocking"> & Partial<Pick<BoardSnapshot, "figures" | "githubCalls" | "load" | "eventSources">>; receivedAt: number }>;

export type RequestHealthDependencies = Readonly<{ latest: () => LatestSnapshot; now?: MillisClock; err?: LineSink; watchdog?: () => WatchdogView | null }>
  & Pick<LoopMonitorDependencies, "every" | "onWindow">;

/** What a test board's health reads: the health view as the board thread asks it. */
export type HealthSource = () => HealthView;
