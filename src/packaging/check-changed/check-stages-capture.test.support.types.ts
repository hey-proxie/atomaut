/** What a captured run printed to stdout, and the answer it gave. */
export interface Captured<T> { printed: string; answer: T }

/** A run whose answer arrives later. */
export type PendingRun<T> = () => Promise<T>;

/** Puts stdout and console.log back as they were before a capture. */
export type RestoreStdout = () => void;
