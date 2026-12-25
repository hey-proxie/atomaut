/** The live-session reads an owner is worked out from: who is running, when each session ended, and what the gate says. */
export type OwnerSessions = { agents: () => string[]; ended: () => Map<string, number>; say: () => void };

/** How one owner reading of a pull request is set up: the open rows the gate read, and the live-session reads. */
export type OwnedOptions = { rows?: unknown[]; io?: OwnerSessions };

/** A ready-row order as `decide` returns it: the cause it is filed under and the row it names. */
export type ReadyRowOrder = { cause: string; subject: string };

/** One row as `offeredByShare` returns it: only its number. */
export type OfferedRow = { number: number };

/** A body that runs once and gives back what it returns. */
export type RunBody<T> = () => T;

/** What a body gave back, with the text it wrote to standard error while it ran. */
export type QuietRun<T> = { value: T; err: string };

/** A capture of standard error: the text gathered so far, and the call that puts the stream back. */
export type StderrCapture = { text: () => string; restore: () => void };
