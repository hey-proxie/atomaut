/** Called with a run's folder before the board looks at it. */
export type BeforeIdle = (directory: string) => void;

/** The clock's time, in milliseconds. */
export type Clock = () => number;
