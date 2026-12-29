/** The limits one repository's read runs under: the longest one call may run, the deadline of the whole read, and the calls the limits ended. */
export type ReadLimits = { timeoutMs: number; deadlineAt: number; timedOut: string[]; };

/** The limits a read is started under, before its list of the calls the limits ended is made. */
export type ReadLimitsInput = { timeoutMs: number; deadlineAt: number; };

/** Starts one read, given the milliseconds it may run, and answers its text. */
export type TimedStart = (timeoutMs: number) => string;

/** Makes one read, which may throw. */
export type ReadOf<T> = () => T;

/** Makes one read that answers `null` when it is refused. */
export type AttemptRead<T> = () => T | null;

/** A thrown value, as far as a read's refusal is told apart: the code and exit status of a failed child, or the code this tool put on it. */
export type Thrown = { code?: unknown; status?: unknown };
