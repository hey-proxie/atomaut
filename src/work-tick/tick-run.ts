/**
 * The state one tick carries from its start to its finish: where it records, its meter, and the wakes it counted.
 */
import type { createMeter } from "./tick-meter.ts";

/**
 * What one tick carries from its start to `finish`: where it records, the meter, how many wakes `wake` reported, and how to run `wake` for the two reports a tick makes about itself (`work-tick-health.ts`).
 */
export type Run = { recordPath: string, costPath: string, censusPath: string, gateSpansPath: string, markerPath: string, start: { at: number, pid: number }, wakeCommand: { node: string, args: string[] }, meter: ReturnType<typeof createMeter>, wakes: number, gateKilled: boolean };
