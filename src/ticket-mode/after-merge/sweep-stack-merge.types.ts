// @ts-check

/** A step the test runs while the board's log is read. */
export type WorkStep = () => Promise<void>;

/** Puts the stream back the way it was. */
export type Restore = () => void;
