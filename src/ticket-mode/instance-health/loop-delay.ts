// @ts-check
import { createHistogram, monitorEventLoopDelay } from "node:perf_hooks";
import type { RecordableHistogram } from "node:perf_hooks";
import type { Callback } from "./index.types.ts";
import type { LoopReading, DelayHistogram, LoopSpan, LoopMonitorDependencies, LoopMonitor, WindowsOptions, FinishedWindow, WithRecord } from "./loop-delay.types.ts";

/** How often the loop is sampled, in ms: the histogram's resolution, and the least delay it can tell from none. */
const RESOLUTION_MS = 10;
/** How long one reading covers, in ms. */
export const LOOP_WINDOW_MS = 60_000;
const NS_PER_MS = 1e6;

/** How many whole windows make the hour. */
export const HOUR_WINDOWS = 60;
/** How many slices a window's samples are copied in. */
const QUANTILES = 200;

/**
 * A delay in ns as ms past the sampling timer, to one decimal place, and never below 0. PURE.
 * The histogram counts the whole gap between two samples, which is RESOLUTION_MS on an idle loop, so that gap is taken off.
 * @param ns the delay in nanoseconds, as Node gives it
 */
const pastResolution = (ns: number): number => Math.max(0, Math.round((ns / NS_PER_MS - RESOLUTION_MS) * 10) / 10);

const unrefInterval = (run: Callback, ms: number): Callback => {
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
  merge = mergeHistogram, onWindow }: LoopMonitorDependencies = {}): LoopMonitor {
  const samples = histogram();
  samples.enable();
  const windows = new LoopWindows({ samples, now, merged, merge, keepHour, onWindow });
  const stopWindows = every(() => windows.endWindow(), LOOP_WINDOW_MS);
  return { read: () => windows.readWindow(), readHour: () => windows.hourSpan(), stop: () => windows.stop(stopWindows) };
}

/** The windows of one monitor: the running one, the last whole one, and the finished ones the hour merges. */
class LoopWindows {
  readonly #deps: WindowsOptions;
  readonly #finished: FinishedWindow[] = [];
  #windowStart: number;
  #kept: LoopReading | null = null;
  #sinceStartMaxMs = 0;

  constructor(dependencies: WindowsOptions) {
    this.#deps = dependencies;
    this.#windowStart = dependencies.now();
  }

  endWindow(): void {
    const kept = this.#takeWindow();
    this.#kept = kept;
    if (this.#deps.keepHour) this.#keepWindow(kept.at);
    this.#deps.samples.reset();
    this.#windowStart = kept.at;
    this.#deps.onWindow?.(kept);
  }

  readWindow(): LoopReading {
    const live = this.#takeWindow();
    return this.#kept === null ? live : { ...this.#kept, sinceStartMaxMs: this.#sinceStartMaxMs };
  }

  hourSpan(): LoopSpan {
    const all = this.#mergedHour();
    const at = this.#deps.now();
    const isEmpty = all.count === 0;
    return { p50Ms: isEmpty ? 0 : pastResolution(all.percentile(50)), p99Ms: isEmpty ? 0 : pastResolution(all.percentile(99)), maxMs: isEmpty ? 0 : pastResolution(all.max), windowMs: at - this.#hourStart() };
  }

  stop(stopWindows: Callback): void {
    stopWindows();
    this.#deps.samples.disable();
  }

  #takeWindow(): LoopReading {
    const live = this.#windowSoFar();
    this.#sinceStartMaxMs = Math.max(this.#sinceStartMaxMs, live.maxMs);
    return { ...live, sinceStartMaxMs: this.#sinceStartMaxMs };
  }

  #windowSoFar(): LoopReading {
    const at = this.#deps.now();
    const isEmpty = this.#deps.samples.count === 0;
    const maxMs = isEmpty ? 0 : pastResolution(this.#deps.samples.max);
    return { p50Ms: isEmpty ? 0 : pastResolution(this.#deps.samples.percentile(50)), p99Ms: isEmpty ? 0 : pastResolution(this.#deps.samples.percentile(99)), maxMs, windowMs: at - this.#windowStart, sinceStartMaxMs: this.#sinceStartMaxMs, at };
  }

  #keepWindow(endedAt: number): void {
    try {
      this.#finished.push({ histogram: this.#mergedWindow(), endedAt });
      if (this.#finished.length > HOUR_WINDOWS) this.#finished.shift();
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // The hour misses this minute; the minute's own reading was taken above.
    }
  }

  #mergedWindow(): RecordableHistogram {
    const window = this.#deps.merged();
    this.#deps.merge(window, this.#deps.samples);
    return window;
  }

  #mergedHour(): RecordableHistogram {
    const all = this.#deps.merged();
    for (const { histogram: window } of this.#finished) this.#deps.merge(all, window as unknown as DelayHistogram);
    this.#deps.merge(all, this.#deps.samples);
    return all;
  }

  #hourStart(): number {
    return this.#finished[0] === undefined ? this.#windowStart : this.#finished[0].endedAt - LOOP_WINDOW_MS;
  }
}

/**
 * Adds the samples of `from` into `into`. A histogram of Node's own recordable kind is added whole; the sampling histogram is copied by its quantiles ({@link QUANTILES} slices and its max), since Node adds
 * only a recordable histogram. Values are at least 1 ns: a histogram records none lower.
 * A copied window's percentiles are therefore read to the nearest half percent, and its max exactly.
 * @param into the histogram the samples are added to
 * @param from the histogram whose samples are added: Node's own, or the sampling histogram
 */
export function mergeHistogram(into: RecordableHistogram, from: DelayHistogram): void {
  if (typeof (from as WithRecord).record === "function") return into.add(from as unknown as RecordableHistogram);
  if (from.count === 0) return;
  const perSlice = Math.max(1, Math.round(from.count / QUANTILES));
  for (let slice = 0; slice < QUANTILES; slice++) {
    const value = Math.max(1, from.percentile(((slice + 0.5) / QUANTILES) * 100));
    for (let sample = 0; sample < perSlice; sample++) into.record(value);
  }
  into.record(Math.max(1, from.max));
}
