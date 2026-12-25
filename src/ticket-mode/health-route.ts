// @ts-check
/**
 * The board's status line and the scripts `scripts/loop-load.ts` and `scripts/loop-watch.ts` read this health view, so its fields must not change without them.
 */
import type { BoardLoad, BoardLoadView } from "./board-load/board-load.ts";
import type { EventSourceRow } from "./change-hints/event-source.ts";
import { startLoopMonitor } from "./instance-health/loop-delay.ts";
import type { LoopMonitor, LoopMonitorDependencies, LoopReading } from "./instance-health/loop-delay.types.ts";
import { createBlockingLedger } from "./instance-health/blocking-ledger.ts";
import type { BlockingLedger, BlockingSite } from "./instance-health/blocking-ledger.types.ts";
import { addCallFigures, callOutcomes, totalOf } from "./outside-calls/call-outcomes.ts";
import type { CallFigures, CallLedger } from "./outside-calls/call-outcomes.types.ts";
import { HOLD_MS, HOLD_WINDOW_MS } from "./instance-health/health-figures.ts";
import type { HealthFigures, MeasuredFigures } from "./instance-health/health-figures.types.ts";
import { rollingCount } from "./outside-calls/rolling-count.ts";
import type { RollingCount } from "./outside-calls/rolling-count.types.ts";
import type { GithubCallCounts } from "../plugins/contracts/call-counts.ts";
import type { BoardSnapshot } from "./thread-messages.ts";
import type { WatchdogView } from "./instance-health/watchdog-record.types.ts";

/**
 * How long the last hour's reading is kept before it is worked out again, in ms. The hour merges sixty histograms, and the snapshot is read at every queue change, so the reading is kept this long.
 */
export const HOUR_READ_MS = 5_000;

/** How many call sites the health view names. */
export const HEALTH_SITES = 10;

/**
 * The board thread's health: its loop's reading as `board`, the call sites that held it the longest in total, the worst first, and what it measured for the rolling figures (`measured`, A11-363): its loop over the last
 * hour, the synchronous holds of the last hour and the calls to Linear and GitHub; and the code host's own count of its calls to GitHub (`githubCalls`, A11-365, null for a host that counts none); and the board's own load (`load`, HEY-274), absent when nothing measures it. Its snapshot carries all of it.
 */
export type HealthView = Readonly<{ loop: Readonly<{ board: LoopReading }>; blocking: readonly BlockingSite[]; measured: MeasuredFigures; githubCalls: GithubCallCounts | null; load?: BoardLoadView }>;

/** What the rolling figures are counted from besides the loop and the ledger: the synchronous holds, and the calls. */
export type FigureSources = Readonly<{ holds: Pick<RollingCount, "total">; calls: Pick<CallLedger, "figures"> }>;

/**
 * Starts measuring the board thread: the loop monitor, and the ledger installed on its `node:child_process`, so every synchronous spawn from here on is timed. Answers the
 * health view's reader, which the board thread's snapshot carries. Made once, at the start of `ticket:serve`. The board's `load`, when it measures one, is told each minute as it ends, and is in the view.
 * A call that held the loop HOLD_MS or longer is a hold, counted for the last hour, which the health view serves and the watchdog's record keeps beside its restarts.
 * @param name the name the ledger reports the board thread's calls under
 * @param load the board's own load, which is told each minute as it ends
 */
export function startHealth(name: string, load?: Pick<BoardLoad, "endMinute" | "view">): Readonly<{ view: () => HealthView; counting: (reader: () => GithubCallCounts | null) => void }> {
  const monitor = startLoopMonitor({ keepHour: true, onWindow: (reading) => load?.endMinute(reading) });
  const hour = memoOver(() => monitor.readHour(), HOUR_READ_MS);
  const holds = rollingCount(HOLD_WINDOW_MS);
  const ledger = createBlockingLedger({ name, onCall: ({ ms }) => { if (ms >= HOLD_MS) holds.add(); } });
  ledger.install();
  let githubCalls: () => GithubCallCounts | null = () => null;
  return { view: () => ({ ...healthView({ read: monitor.read, readHour: hour }, ledger, { sources: { holds, calls: callOutcomes }, githubCalls }), ...(load === undefined ? {} : { load: load.view() }) }), counting: (reader) => { githubCalls = reader; } };
}

/**
 * The health view of a monitor, a ledger, the figures' sources and the code host's call counts.
 * @param monitor the loop monitor, which reads the board thread's loop and its hour
 * @param ledger the ledger of the call sites that held the board thread
 * @param options the figures' sources, and the code host's count of its calls
 * @param options.sources the holds and the calls the rolling figures are counted from
 * @param options.githubCalls reads the code host's count of its calls to GitHub, null for a host that counts none
 */
export function healthView(monitor: Pick<LoopMonitor, "read" | "readHour">, ledger: Pick<BlockingLedger, "worst">, options: { sources: FigureSources; githubCalls?: () => GithubCallCounts | null }): HealthView {
  const { sources, githubCalls = () => null } = options;
  const loop = monitor.read();
  return { loop: { board: loop }, blocking: ledger.worst(HEALTH_SITES), measured: { loop, hour: monitor.readHour(), holds: sources.holds.total(), calls: sources.calls.figures() }, githubCalls: githubCalls() };
}

/**
 * `read`, remembered for `ms`.
 * @param read the reading to keep
 * @param ms how long a reading is kept, in ms
 * @param now the clock, in ms since the epoch
 */
export function memoOver<T>(read: () => T, ms: number, now: () => number = Date.now): () => T {
  let kept: Readonly<{ at: number; value: T }> | null = null;
  return () => {
    const at = now();
    if (kept === null || at - kept.at >= ms) kept = { at, value: read() };
    return kept.value;
  };
}

/** `figures` with `calls` in place of its own, and the one failure figure worked out again from them (A11-436). PURE. */
const withCalls = (figures: HealthFigures, calls: CallFigures): HealthFigures => ({ ...figures, calls, outsideCalls: totalOf(calls) });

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

export type RequestHealthDeps = Readonly<{ latest: () => LatestSnapshot; now?: () => number; err?: (line: string) => void; watchdog?: () => WatchdogView | null }>
  & Pick<LoopMonitorDependencies, "every" | "onWindow">;

/**
 * Starts measuring the request thread: its own loop monitor, and a ledger on its own `node:child_process` (each thread has its own) that counts every synchronous spawn after
 * `listening` and says each as an ERROR. Answers the health view's reader. Made once, at the start of the request thread.
 * `every` and `onWindow` are the loop monitor's: what drives its windows, and who is told each window's reading.
 * @param deps the request thread's inputs
 * @param deps.latest the latest snapshot the board thread posted, and when it came
 * @param deps.now the clock, in ms since the epoch
 * @param deps.err where a synchronous spawn's error line is written
 * @param deps.watchdog reads the watchdog's record, or null when it has none
 * @param deps.every what drives the loop monitor's windows
 * @param deps.onWindow who is told each window's reading
 */
export function startRequestHealth({ latest, now = Date.now, err = (line) => process.stderr.write(line), watchdog = () => null, every, onWindow }: RequestHealthDeps): Readonly<{ listening: () => void; view: () => RequestHealthView }> {
  const monitor = startLoopMonitor({ every, onWindow });
  const calls = countRequestSpawns(err);
  return {
    listening: () => {
      calls.answering = true;
    },
    view: () => requestHealthView(monitor.read(), latest(), { now: now(), syncCalls: calls.syncCalls, watchdog: watchdog(), pageCalls: callOutcomes.figures() }),
  };
}

function countRequestSpawns(err: (line: string) => void): { answering: boolean; syncCalls: number } {
  const calls = { answering: false, syncCalls: 0 };
  createBlockingLedger({ name: "ticket:serve request thread", err, onCall: ({ site, program }) => {
    if (!calls.answering) return;
    calls.syncCalls += 1;
    err(`ERROR request thread: synchronous ${program} at ${site}\n`);
  } }).install();
  return calls;
}

/**
 * The health view of the request thread's reading, the latest snapshot at `now`, the request thread's synchronous spawns since it listened, and the watchdog's record. The request thread's own calls to Linear and GitHub are added to the board thread's, since both are the instance's calls. PURE.
 * @param requests the request thread's loop reading
 * @param latest the latest snapshot, and when it came
 * @param options the clock, the request thread's synchronous spawns, the watchdog's record and the request thread's own calls
 * @param options.now the clock, in ms since the epoch
 * @param options.syncCalls the request thread's synchronous spawns since it listened
 * @param options.watchdog the watchdog's record, or null when it has none
 * @param options.pageCalls the request thread's own calls to Linear and GitHub, or null
 */
export function requestHealthView(requests: LoopReading, latest: LatestSnapshot, options: { now: number; syncCalls: number; watchdog?: WatchdogView | null; pageCalls?: CallFigures | null }): RequestHealthView {
  const { now, syncCalls, watchdog = null, pageCalls = null } = options;
  const figures = latest.snapshot.figures ?? null;
  return { loop: { requests, board: latest.snapshot.loop }, boardSnapshotAgeMs: Math.max(0, now - latest.receivedAt), blocking: latest.snapshot.blocking, requestThreadSyncCalls: syncCalls,
    figures: figures === null || pageCalls === null ? figures : withCalls(figures, addCallFigures(figures.calls, pageCalls)), watchdog, githubCalls: latest.snapshot.githubCalls ?? null, load: latest.snapshot.load ?? null, eventSources: latest.snapshot.eventSources ?? null };
}
