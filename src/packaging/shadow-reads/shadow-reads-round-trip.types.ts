/** A block of work that runs while the clock is pinned, and returns what it computes. */
export type ClockedBody<T> = () => T;
/** Puts the clock back the way it was before it was pinned. */
export type ClockRestore = () => void;
/** The orders a `blocker-cleared` check counts, each with its cause. */
export type CausedOrder = { cause: string };
/** A tick written with the real tap and read back the way the runner does: its arguments, its file text and any diagnostic. */
export type TappedRecord = { args: { closings?: Map<number, number> }; text: string; diagnostic?: string };
