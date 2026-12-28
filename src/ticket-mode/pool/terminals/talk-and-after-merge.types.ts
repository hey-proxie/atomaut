/** Runs while a talk is under way, between the pool's ticks. */
export type WhileRunning = () => void;

/** A board's clock, as a test sets it. */
export type Clock = () => number;
