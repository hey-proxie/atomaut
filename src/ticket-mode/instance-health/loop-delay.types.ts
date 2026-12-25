import type { RecordableHistogram } from "node:perf_hooks";

/** One thread's loop delay: p50, p99 and max in ms over `windowMs` ending at `at` (ms since the epoch), and the worst since the monitor started. */
export type LoopReading = Readonly<{ p50Ms: number; p99Ms: number; maxMs: number; windowMs: number; sinceStartMaxMs: number; at: number }>;

/** The part of `perf_hooks`' histogram the monitor reads: nanoseconds, as Node gives them. */
export type DelayHistogram = Readonly<{ count: number; max: number; percentile: (percentile: number) => number; reset: () => void; enable: () => unknown; disable: () => unknown }>;

/** The loop's delay over a stretch longer than one window: p50, p99 and max in ms, and how long the stretch is, in ms. */
export type LoopSpan = Readonly<{ p50Ms: number; p99Ms: number; maxMs: number; windowMs: number }>;

export type LoopMonitorDependencies = Readonly<{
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

export type WindowsOptions = Readonly<{
  samples: DelayHistogram;
  now: () => number;
  merged: () => RecordableHistogram;
  merge: (into: RecordableHistogram, from: DelayHistogram) => void;
  keepHour: boolean;
  onWindow?: (reading: LoopReading) => void;
}>;

/** One finished window the monitor keeps: its histogram and when it ended, in ms since the epoch. */
export type FinishedWindow = { histogram: RecordableHistogram; endedAt: number };

/** A histogram value that may take a recording, as Node's histograms do. */
export type WithRecord = { record?: unknown };

/** A histogram stand-in's values, when it has them. */
export type ValuesSource = { values?: () => number[] };

/** A histogram stand-in: the delay histogram, with the samples it adds and keeps. */
export type StubHistogram = DelayHistogram & { add: (ms: number) => void; values: () => number[] };

/** A quiet window's parts: the histogram it adds to, the clock it ticks, and the window's end. */
export type QuietWindow = { histogram: { add: (ms: number) => void }; tick: (ms: number) => void; endWindow: () => void };
