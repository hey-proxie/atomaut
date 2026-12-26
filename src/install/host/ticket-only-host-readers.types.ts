/** What a test runs and gets back: a step that returns its result. */
export type Run<T> = () => T;

/** A directory holding a fake `gh`, and the log file that `gh` writes its arguments to. */
export type RecordingGh = { bin: string; log: string };

/** An optional `PATH` for a run on a ticket-only host, which the run keeps as it is when none is given. */
export type PathChoice = { path?: string };

/** Makes a new empty folder named after `name` each time it is called, and answers its path. */
export type NamedDirectory = (name: string) => string;
