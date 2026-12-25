/** The types of tick-meter.ts. */

/** One named step's readings: its wall time, and its CPU time when it was read. */
export type PhaseReading = { wallMs: number; cpuMs?: number; };

/** Every phase of a tick, by its name. */
export type PhaseReadings = Record<string, PhaseReading>;

/** The CPU of the process: its own, and its children's, in milliseconds. */
export type CpuReading = { selfMs: number; childrenMs: number; };

/** A named step of a tick, which runs and gives back its result. */
export type Step<T> = () => T;

/** Every source the meter reads: the clock, the CPU, the uptime, the peak memory, the phase starts, and the phases read so far. */
export type MeterSources = {
  clock: () => number;
  cpu: () => CpuReading;
  uptimeMs: () => number;
  maxRssKb: () => number;
  begun: (name: string) => void;
  phases: PhaseReadings;
};

/** The sources a meter is made with, each optional: a test gives numbers, and the defaults are the real ones. */
export type MeterOptions = { clock?: () => number; cpu?: () => CpuReading; uptimeMs?: () => number; maxRssKb?: () => number; begun?: (name: string) => void; };
