/** The types of tick-run-fixture.ts. */

/** One tick to run: its gate and wake sources, whether the cost file is a directory, and how many ticks to run. */
export type Tick = { gate: string; wake?: string; costIsADirectory?: boolean; ticks?: number };

/** The wall-clock and CPU readings a scripted clock gives back, one per read, in milliseconds. */
export type ScriptedReadings = { wall: number[]; cpu: number[] };

/** A step that is given a temporary directory and gives back a result. */
export type DirectoryUse<T> = (directory: string) => T;
