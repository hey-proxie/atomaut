/** Tells whether a process id is running. */
export type ProcessCheck = (pid: number) => boolean;

/** Reads the text of a file, or null when it cannot be read. */
export type TextRead = (path: string) => string | null;

/** A piece of work that is run, and whose result is returned. */
export type Work<T> = () => T;

/** How the update lock is taken: whether a process id is running, and which attempt this is. */
export type LockTake = { isRunning: ProcessCheck; attempt: number };
