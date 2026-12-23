// @ts-check
import { createHistogram, monitorEventLoopDelay, type RecordableHistogram } from "node:perf_hooks";

/** How often the loop is sampled, in ms: the histogram's resolution, and the least delay it can tell from none. */
const RESOLUTION_MS = 10;
/** How long one reading covers, in ms. */
export const LOOP_WINDOW_MS = 60_000;
const NS_PER_MS = 1e6;

/** One thread's loop delay: p50, p99 and max in ms over `windowMs` ending at `at` (ms since the epoch), and the worst since the monitor started. */
export type LoopReading = Readonly<{ p50Ms: number; p99Ms: number; maxMs: number; windowMs: number; sinceStartMaxMs: number; at: number }>;

/** The part of `perf_hooks`' histogram the monitor reads: nanoseconds, as Node gives them. */
export type DelayHistogram = Readonly<{ count: number; max: number; percentile: (percentile: number) => number; reset: () => void; enable: () => unknown; disable: () => unknown }>;

/** How many whole windows make the hour. */
export const HOUR_WINDOWS = 60;
/** How many slices a window's samples are copied in. */
const QUANTILES = 200;

/** The loop's delay over a stretch longer than one window: p50, p99 and max in ms, and how long the stretch is, in ms. */
export type LoopSpan = Readonly<{ p50Ms: number; p99Ms: number; maxMs: number; windowMs: number }>;

export type LoopMonitorDeps = Readonly<{
  histogram?: () => DelayHistogram;
  now?: () => number;
  /** Calls `run` every `ms`, and answers how to stop it: an unref'd `setInterval` unless a test drives the windows itself. */
  every?: (run: () => void, ms: number) => () => void;
  /** Keep the finished windows for the hour (`readHour`): off unless asked, since sixty windows are some 9 MB of native memory and only the board thread reads the hour. Without it `readHour` is the window so far. */
  keepHour?: boolean;
  /** Told each window's reading as the window ends. */
  onWindow?: (reading: LoopReading) => void;
  /** A histogram to merge windows into: Node's own unless a test gives its own. */
  merged?: () => RecordableHistogram;
  /** Adds the samples of `from` into `into`: `into.add(from)`, which Node does only for its own histograms, unless a test gives its own. */
  merge?: (into: RecordableHistogram, from: DelayHistogram) => void;
}>;

export type LoopMonitor = Readonly<{
  read: () => LoopReading;
  /** The last hour: the finished windows (at most HOUR_WINDOWS) and the one so far, merged. Merging keeps the percentiles of every sample in it, where an average of the minutes' percentiles would not. */
  readHour: () => LoopSpan;
  stop: () => void;
}>;

/**
 * A delay in ns as ms past the sampling timer, to one decimal place, and never below 0. PURE.
 * The histogram counts the whole gap between two samples, which is RESOLUTION_MS on an idle loop, so that gap is taken off.
 * @param ns the delay in nanoseconds, as Node gives it
 */
const pastResolution = (ns: number): number => Math.max(0, Math.round((ns / NS_PER_MS - RESOLUTION_MS) * 10) / 10);

const unrefInterval = (run: () => void, ms: number): (() => void) => {
  const timer = setInterval(run, ms);
  timer.unref();
  return () => clearInterval(timer);
};

/**
 * Starts measuring this thread's loop. `read` answers the last whole window, or the one so far before the first ends; `stop` ends the sampling. `onWindow` is told each window's reading as it ends.
 * A held loop answers nothing: a synchronous call of 2 s is a request that waits 2 s, so the reading is how long a request would have waited.
 * The histogram starts again at each window's end, so a stall an hour ago does not stand in today's p99, while one in the window so far already counts towards the worst since start.
 * Each thread or process makes its own, since a histogram measures the loop it was made on.
 * A measurement is never worth a throw out of a timer, so a window that cannot be kept is left out of the hour.
 * @param deps the monitor's options, all optional
 * @param deps.histogram the sampling histogram, Node's own unless a test gives one
 * @param deps.now the clock, in ms since the epoch
 * @param deps.every runs a function on each window's end and answers how to stop it
 * @param deps.keepHour whether the finished windows are kept for the hour
 * @param deps.merged makes an empty histogram to merge the windows into
 * @param deps.merge adds the samples of one histogram into another
 * @param deps.onWindow is told each window's reading as it ends
 */
export function startLoopMonitor({ histogram = () => monitorEventLoopDelay({ resolution: RESOLUTION_MS }), now = Date.now, every = unrefInterval, keepHour = false, merged = createHistogram,
  merge = mergeHistogram, onWindow }: LoopMonitorDeps = {}): LoopMonitor {
  const samples = histogram();
  samples.enable();
  let windowStart = now();
  let kept: LoopReading | null = null;
  let sinceStartMaxMs = 0;
  const finished: { histogram: RecordableHistogram; endedAt: number }[] = [];

  const windowSoFar = (): LoopReading => {
    const at = now();
    const empty = samples.count === 0;
    const maxMs = empty ? 0 : pastResolution(samples.max);
    return { p50Ms: empty ? 0 : pastResolution(samples.percentile(50)), p99Ms: empty ? 0 : pastResolution(samples.percentile(99)), maxMs, windowMs: at - windowStart, sinceStartMaxMs, at };
  };
  const takeWindow = (): LoopReading => {
    const live = windowSoFar();
    sinceStartMaxMs = Math.max(sinceStartMaxMs, live.maxMs);
    return { ...live, sinceStartMaxMs };
  };
  const keep = (endedAt: number): void => {
    try {
      const window = merged();
      merge(window, samples);
      finished.push({ histogram: window, endedAt });
      if (finished.length > HOUR_WINDOWS) finished.shift();
    } catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // The hour misses this minute; the minute's own reading was taken above.
    }
  };
  const stopWindows = every(() => {
    kept = takeWindow();
    if (keepHour) keep(kept.at);
    samples.reset();
    windowStart = kept.at;
    onWindow?.(kept);
  }, LOOP_WINDOW_MS);

  const hour = (): LoopSpan => {
    const all = merged();
    for (const { histogram: window } of finished) merge(all, window as unknown as DelayHistogram);
    merge(all, samples);
    const at = now();
    const empty = all.count === 0;
    return { p50Ms: empty ? 0 : pastResolution(all.percentile(50)), p99Ms: empty ? 0 : pastResolution(all.percentile(99)), maxMs: empty ? 0 : pastResolution(all.max), windowMs: at - (finished[0] === undefined ? windowStart : finished[0].endedAt - LOOP_WINDOW_MS) };
  };

  return {
    read: () => {
      const live = takeWindow();
      return kept === null ? live : { ...kept, sinceStartMaxMs };
    },
    readHour: hour,
    stop: () => {
      stopWindows();
      samples.disable();
    },
  };
}

/**
 * Adds the samples of `from` into `into`. A histogram of Node's own recordable kind is added whole; the sampling histogram is copied by its quantiles ({@link QUANTILES} slices and its max), since Node adds
 * only a recordable histogram. Values are at least 1 ns: a histogram records none lower.
 * A copied window's percentiles are therefore read to the nearest half percent, and its max exactly.
 * @param into the histogram the samples are added to
 * @param from the histogram whose samples are added: Node's own, or the sampling histogram
 */
export function mergeHistogram(into: RecordableHistogram, from: DelayHistogram): void {
  if (typeof (from as { record?: unknown }).record === "function") return into.add(from as unknown as RecordableHistogram);
  if (from.count === 0) return;
  const perSlice = Math.max(1, Math.round(from.count / QUANTILES));
  for (let slice = 0; slice < QUANTILES; slice++) {
    const value = Math.max(1, from.percentile(((slice + 0.5) / QUANTILES) * 100));
    for (let sample = 0; sample < perSlice; sample++) into.record(value);
  }
  into.record(Math.max(1, from.max));
}
