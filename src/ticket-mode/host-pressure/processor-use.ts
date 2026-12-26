// @ts-check
/**
 * How much of the host's processors is in use (HEY-451). PURE, but for what {@link processorWatch} remembers.
 *
 * THE LOAD DOES NOT SAY IT: it counts every task that waits for a core, also one that is confined to a few and may not use the idle ones. `/proc/stat` counts the time each processor spent, so the share that was not idle
 * between two looks is what the host really does. One look counts time since the boot, so there is no share until the host has been seen twice.
 */
import type { HostSample } from "./sample.types.ts";
import type { ProcessorStat, ProcessorTicks, TicksAt, WatchProcessors } from "./processor-use.types.ts";

/** The share of the processors in use at which a host is full. */
export const FULL_SHARE = 0.8;

/** The time the share is taken over: three looks. One look of 5 s would flip the brake on a short build. */
export const PROCESSOR_WINDOW_MS = 15_000;

/** The fields of the `cpu` line that make up the time, `user` to `steal`: `guest` and `guest_nice` are in `user` and `nice` already. */
const TIME_FIELDS = 8;
const IDLE_FIELD = 3;
const IOWAIT_FIELD = 4;

/** `share` as whole percent, rounded down so that a share under {@link FULL_SHARE} never reads as it. PURE. */
export const percentOf = (share: number): number => Math.floor(share * 100 + 1e-9);

/** The processors' time and the runnable tasks that `text`, that of `/proc/stat`, gives, or null when its `cpu` line cannot be read. Steal counts as in use: this host cannot have that time. PURE. */
export function parseProcessorStat(text: string): ProcessorStat | null {
  const fields = /^cpu +(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/).map(Number) ?? [];
  if (fields.length < TIME_FIELDS || fields.some((field) => !Number.isFinite(field))) return null;
  const total = fields.slice(0, TIME_FIELDS).reduce((sum, field) => sum + field, 0);
  const runnable = /^procs_running (\d+)$/m.exec(text)?.[1];
  return { ticks: { busy: total - fields[IDLE_FIELD]! - fields[IOWAIT_FIELD]!, total }, runnable: runnable === undefined ? null : Number(runnable) };
}

/** A watch over the processors: given each sample as it is read, it answers the sample with the share `inUse` over {@link PROCESSOR_WINDOW_MS}. A counter that goes down, or a look with none, starts again. */
export function processorWatch(): WatchProcessors {
  let readings: readonly TicksAt[] = [];
  return (sample) => {
    readings = recentWith(readings, sample.at, sample.processors);
    return withShare(sample, readings);
  };
}

/** The `kept` readings still within the window at `at`, then the one of `ticks`. PURE. */
function recentWith(kept: readonly TicksAt[], at: number, ticks: ProcessorTicks | undefined): readonly TicksAt[] {
  if (ticks === undefined) return [];
  const last = kept.at(-1)?.ticks;
  const isReset = last !== undefined && (ticks.total < last.total || ticks.busy < last.busy);
  const recent = isReset ? [] : kept.filter((each) => at - each.at <= PROCESSOR_WINDOW_MS);
  return [...recent, { at, ticks }];
}

/** `sample` with the share of the processors in use over its `readings`, or as it is when they give none. PURE. */
function withShare(sample: HostSample, readings: readonly TicksAt[]): HostSample {
  const first = readings[0]?.ticks;
  const last = readings.at(-1)?.ticks;
  if (first === undefined || last === undefined || last.total <= first.total) return sample;
  return { ...sample, inUse: (last.busy - first.busy) / (last.total - first.total) };
}
