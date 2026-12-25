/** A check run inside a scratch project, with nothing handed back. */
export type ProjectAssertion = () => void;

/** A block of code run for the value it returns. */
export type RunBody<T> = () => T;

/** The failure a fake code host operation is set to give, with the message it carries. */
export type FilingFailure = { operation: string; message: string };

/** The read-back a happy-path filing answers with, when it is not the filed row. */
export type ReadBackOverrides = { readBackBody?: string; readBackMilestone?: string };

/** A filing's session and overrides, with the body and milestone it reads back with. */
export type FilingRunGiven = ReadBackOverrides & { session: string; overrides: Record<string, unknown> };

/** One board add the fake code host logged: the project's owner, its number and the row's URL. */
export type BoardItemAdd = { owner: string; number: number; url: string };

/** What a captured write returned, and the text that was written. */
export type CapturedWrites<T> = { result: T; text: string };

/** Receives each chunk written to a redirected stream. */
export type WriteHandler = (chunk: string) => void;
