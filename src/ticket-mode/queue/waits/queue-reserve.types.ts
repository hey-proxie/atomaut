/** When a pass runs and how long a run waits on files before it holds a reservation (`tickets.overlapReserveMinutes`), both in milliseconds. */
export type Clock = Readonly<{ now: number; reserveAfterMs: number }>;
