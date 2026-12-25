/** A callback that a timer or a teardown runs, with no value. */
export type Callback = () => void;

/** A clock: the time in ms since the epoch. */
export type Clock = () => number;
