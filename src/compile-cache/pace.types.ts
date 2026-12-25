/** Reads the clock, in epoch ms */
export type ClockReader = () => number;

/** Waits for the given number of milliseconds */
export type PauseWait = (ms: number) => void;

/** Reads the pressure on the cache's disk, `null` when there is none */
export type PressureReader = () => string | null;

/** The clock, pause and pressure seams a pace is run over; each is optional */
export type PaceSeams = Readonly<{
  now?: ClockReader;
  pause?: PauseWait;
  pressure?: PressureReader;
}>;
