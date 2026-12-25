/** Makes a clone of `from` in `to`, throwing when git cannot. */
export type CloneMaker = (from: string, to: string) => void;

/** One failed clone attempt: its number, counted from 1, and what the clone threw. */
export type RetryAttempt = { attempt: number; error: unknown };

/** The part of a failed clone's error that git's own message is read from. */
export type CloneFailure = { stderr?: unknown };
