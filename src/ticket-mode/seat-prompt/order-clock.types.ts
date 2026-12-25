/**
 * The clock of a seat's last order: the time, when the seat's last order was recorded, the way to record one, and where the seat's own end-of-wake state file is.
 * WHEN THE SEAT'S LAST ORDER LANDED, for a decision that must read the clock and not a transcript. Without a clock the answer is "cannot tell", which is a clear.
 */
export type OrderClock = { now: () => number, lastOrderAt: (label: string) => number | null, recordOrder: (label: string) => void, stateFile?: (label: string) => string | null };

/** The clock's time source: the time now, in milliseconds. */
export type ClockNow = () => number;
