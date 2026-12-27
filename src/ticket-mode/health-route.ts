// @ts-check
/**
 * The board's status line and the scripts `scripts/loop-load.ts` and `scripts/loop-watch.ts` read this health view, so its fields must not change without them.
 */
import type { BoardLoad } from "./board-load/board-load.ts";
import { startLoopMonitor } from "./instance-health/loop-delay.ts";
import { createBlockingLedger } from "./instance-health/blocking-ledger.ts";
import { addCallFigures, callOutcomes, totalOf } from "./outside-calls/call-outcomes.ts";
import { HOLD_MS, HOLD_WINDOW_MS } from "./instance-health/health-figures.ts";
import { rollingCount } from "./outside-calls/rolling-count.ts";
import { loopHoldRecord } from "./loop-holds/record.ts";
import { startHoldWatcher } from "./loop-holds/watcher.ts";
import type { GithubCallsReader, HealthReader, HealthView, HealthViewOptions, KeptReading, LatestSnapshot, LineSink, MillisClock, RequestHealthDependencies, RequestHealthHandle, RequestHealthOptions, RequestHealthView, RequestSpawnCount, ValueReader } from "./health-route.types.ts";
import type { LoopMonitor, LoopReading } from "./instance-health/loop-delay.types.ts";
import type { BlockingLedger } from "./instance-health/blocking-ledger.types.ts";
import type { CallFigures } from "./outside-calls/call-outcomes.types.ts";
import type { HealthFigures } from "./instance-health/health-figures.types.ts";

/**
 * How long the last hour's reading is kept before it is worked out again, in ms. The hour merges sixty histograms, and the snapshot is read at every queue change, so the reading is kept this long.
 */
export const HOUR_READ_MS = 5_000;

/** How many call sites the health view names. */
export const HEALTH_SITES = 10;



/**
 * Starts measuring the board thread: the loop monitor, and the ledger installed on its `node:child_process`, so every synchronous spawn from here on is timed. Answers the
 * health view's reader, which the board thread's snapshot carries. Made once, at the start of `ticket:serve`. The board's `load`, when it measures one, is told each minute as it ends, and is in the view.
 * A call that held the loop HOLD_MS or longer is a hold, counted for the last hour, which the health view serves and the watchdog's record keeps beside its restarts.
 * A hold of the thread itself over a second, whatever held it, is named and counted by the watcher of `loop-holds/` (HEY-490).
 * @param name the name the ledger reports the board thread's calls under
 * @param load the board's own load, which is told each minute as it ends
 */
export function startHealth(name: string, load?: Pick<BoardLoad, "endMinute" | "view">): HealthReader {
  const monitor = startLoopMonitor({ keepHour: true, onWindow: (reading) => load?.endMinute(reading) });
  const hour = memoOver(() => monitor.readHour(), HOUR_READ_MS);
  const holds = rollingCount(HOLD_WINDOW_MS);
  const ledger = createBlockingLedger({ name, onCall: ({ ms }) => { if (ms >= HOLD_MS) holds.add(); } });
  ledger.install();
  const isWatching = isHoldWatcherOn(process.env);
  if (isWatching) startHoldWatcher({ name, record: loopHoldRecord });
  let githubCalls: GithubCallsReader = noGithubCalls;
  return { view: () => ({ ...healthView({ read: monitor.read, readHour: hour }, ledger, { sources: { holds, calls: callOutcomes, loopHolds: isWatching ? loopHoldRecord : undefined }, githubCalls }), ...(load === undefined ? {} : { load: load.view() }) }), counting: (reader) => { githubCalls = reader; } };
}

const noGithubCalls = (): null => null;

/** Whether the watcher of holds runs under `environment`: always, unless `ATOMAUT_LOOP_HOLDS` is `off`, which is how its own cost is measured on a host (HEY-490). PURE. */
export const isHoldWatcherOn = (environment: Readonly<Record<string, string | undefined>>): boolean => environment.ATOMAUT_LOOP_HOLDS !== "off";

/**
 * The health view of a monitor, a ledger, the figures' sources and the code host's call counts.
 * @param monitor the loop monitor, which reads the board thread's loop and its hour
 * @param ledger the ledger of the call sites that held the board thread
 * @param options the figures' sources, and the code host's count of its calls
 * @param options.sources the holds and the calls the rolling figures are counted from
 * @param options.githubCalls reads the code host's count of its calls to GitHub, null for a host that counts none
 */
export function healthView(monitor: Pick<LoopMonitor, "read" | "readHour">, ledger: Pick<BlockingLedger, "worst">, options: HealthViewOptions): HealthView {
  const { sources, githubCalls = () => null } = options;
  const loop = monitor.read();
  const loopHolds = sources.loopHolds?.figures();
  const measured = { loop, hour: monitor.readHour(), holds: sources.holds.total(), calls: sources.calls.figures(), ...(loopHolds === undefined ? {} : { loopHolds }) };
  return { loop: { board: loop }, blocking: ledger.worst(HEALTH_SITES), measured, githubCalls: githubCalls() };
}

/**
 * `read`, remembered for `ms`.
 * @param read the reading to keep
 * @param ms how long a reading is kept, in ms
 * @param now the clock, in ms since the epoch
 */
export function memoOver<T>(read: ValueReader<T>, ms: number, now: MillisClock = Date.now): ValueReader<T> {
  let kept: KeptReading<T> | null = null;
  return () => {
    const at = now();
    if (kept === null || at - kept.at >= ms) kept = { at, value: read() };
    return kept.value;
  };
}

/** `figures` with `calls` in place of its own, and the one failure figure worked out again from them (A11-436). PURE. */
const withCalls = (figures: HealthFigures, calls: CallFigures): HealthFigures => ({ ...figures, calls, outsideCalls: totalOf(calls) });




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
export function startRequestHealth({ latest, now = Date.now, err: error = (line) => process.stderr.write(line), watchdog = () => null, every, onWindow }: RequestHealthDependencies): RequestHealthHandle {
  const monitor = startLoopMonitor({ every, onWindow });
  const calls = countRequestSpawns(error);
  return {
    listening: () => {
      calls.answering = true;
    },
    view: () => requestHealthView(monitor.read(), latest(), { now: now(), syncCalls: calls.syncCalls, watchdog: watchdog() ?? undefined, pageCalls: callOutcomes.figures() }),
  };
}

function countRequestSpawns(error: LineSink): RequestSpawnCount {
  const calls = { answering: false, syncCalls: 0 };
  createBlockingLedger({ name: "ticket:serve request thread", err: error, onCall: ({ site, program }) => {
    if (!calls.answering) return;
    calls.syncCalls += 1;
    error(`ERROR request thread: synchronous ${program} at ${site}\n`);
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
export function requestHealthView(requests: LoopReading, latest: LatestSnapshot, options: RequestHealthOptions): RequestHealthView {
  const { now, syncCalls, watchdog, pageCalls } = options;
  const figures = latest.snapshot.figures ?? null;
  return { loop: { requests, board: latest.snapshot.loop }, boardSnapshotAgeMs: Math.max(0, now - latest.receivedAt), blocking: latest.snapshot.blocking, requestThreadSyncCalls: syncCalls,
    figures: figures === null || pageCalls === undefined ? figures : withCalls(figures, addCallFigures(figures.calls, pageCalls)), watchdog: watchdog ?? null, githubCalls: latest.snapshot.githubCalls ?? null, load: latest.snapshot.load ?? null, eventSources: latest.snapshot.eventSources ?? null };
}
