import type { CpuProfile, Tick } from "./loop-holds.types.ts";

/** What a watcher's test sets and reads of the thread it made: its clocks, its processor time, its profiler and the look the watcher asked to have repeated. */
export type MadeThread = { at: number; wallAheadMs: number; cpuUs: number; starts: number; stops: number; takesMs: number; isProfilerBroken: boolean; isStopped: boolean; profile: CpuProfile; look: Tick };
