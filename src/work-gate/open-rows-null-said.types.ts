/** A call that is captured: it runs, and gives back what it returned. */
export type CapturedRun<T> = () => T;

/** What the process wrote to stderr while a call ran, and what the call returned. */
export type StderrOutcome<T> = { value: T; said: string; };
