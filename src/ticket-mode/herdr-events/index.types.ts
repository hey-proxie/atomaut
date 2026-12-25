/** A line of the program's log, written to the log file or the console. */
export type LogWriter = (line: string) => void;

/** A cleanup that a test starts, and that runs after it. */
export type AfterTest = () => unknown;

/** Ends a subscription, or a listening to one. */
export type Unsubscribe = () => void;
